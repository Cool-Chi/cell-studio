import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import {
  computeMobilePlotStageMetrics,
  type PlotAspectRatioPreset,
} from '../../analysis/electronic';
import type { MobileSheetSnap } from '../RightPanelShell';

export interface UsePlotMobileFlipOptions {
  readonly isMobileSheetFlip: boolean;
  readonly mobileSheetSnap: MobileSheetSnap;
  readonly aspectRatioPreset: PlotAspectRatioPreset;
  readonly hasData: boolean;
  readonly previewContainerSize: { readonly width: number; readonly height: number } | null;
  readonly viewBox: { readonly width: number; readonly height: number } | null;
  readonly setPreviewContainerSize: (
    size: { readonly width: number; readonly height: number } | null,
  ) => void;
  readonly getInitialBottomInset?: () => number;
  readonly registerBottomInsetListener?: (
    listener: ((insetPx: number, phase?: 'frame' | 'commit') => void) | null,
  ) => void;
}

export interface InitialStageTransformState {
  readonly active: boolean;
  readonly plotTransformCss: string;
  readonly hudOpacity: number;
  readonly hudHidden: boolean;
  readonly hudTransformCss: string;
}

/**
 * Manages electronic plot container sizing and stage transforms with strict separation
 * between Pipeline A (desktop/tablet ResizeObserver, transform always 'none') and
 * Pipeline B (portrait mobile bottom-sheet 60fps GPU follow + 240ms WAAPI FLIP morph).
 */
export function usePlotMobileFlip({
  isMobileSheetFlip,
  mobileSheetSnap,
  aspectRatioPreset,
  hasData,
  previewContainerSize,
  viewBox,
  setPreviewContainerSize,
  getInitialBottomInset,
  registerBottomInsetListener,
}: UsePlotMobileFlipOptions) {
  const plotStageHostRef = useRef<HTMLDivElement | null>(null);
  const plotInnerStageRef = useRef<HTMLDivElement | null>(null);
  const plotSvgRef = useRef<SVGSVGElement | null>(null);
  const hudFloatingWrapperRef = useRef<HTMLDivElement | null>(null);
  const liveBottomInsetPxRef = useRef<number>(getInitialBottomInset?.() ?? 0);
  const resizeRafRef = useRef<number | null>(null);
  const lastCommittedContainerSizeRef = useRef<{ width: number; height: number } | null>(null);
  const prevMobileSheetFlipRef = useRef<boolean>(isMobileSheetFlip);
  const prevAspectRatioPresetRef = useRef<PlotAspectRatioPreset>(aspectRatioPreset);
  const pendingMobileFlipRef = useRef<{
    readonly firstRect: {
      readonly left: number;
      readonly top: number;
      readonly width: number;
      readonly height: number;
    };
    readonly prevViewBox: {
      readonly width: number;
      readonly height: number;
    };
  } | null>(null);
  const activeFlipAnimationRef = useRef<Animation | null>(null);
  const stageMetricsRef = useRef<{
    hostWidth: number;
    hostHeight: number;
    innerTopOffset: number;
    innerWidth: number;
    innerHeight: number;
  }>({
    hostWidth: 390,
    hostHeight: 640,
    innerTopOffset: 8,
    innerWidth: 374,
    innerHeight: 624,
  });

  const hideHudForMobileSheet = isMobileSheetFlip && mobileSheetSnap !== 'collapsed';

  const latestViewBoxRef = useRef<{ readonly width: number; readonly height: number }>(
    viewBox ?? { width: 960, height: 540 },
  );
  latestViewBoxRef.current = viewBox ?? { width: 960, height: 540 };

  const aspectRatioPresetRef = useRef<PlotAspectRatioPreset>(aspectRatioPreset);
  aspectRatioPresetRef.current = aspectRatioPreset;

  const setPreviewContainerSizeRef = useRef(setPreviewContainerSize);
  setPreviewContainerSizeRef.current = setPreviewContainerSize;

  // Resolve effective extra sheet inset above the 48px collapsed bar (Pipeline B mobile-sheet-flip only)
  const resolveEffectiveSheetInsetPx = useCallback(
    (explicitInsetPx?: number): number => {
      if (!isMobileSheetFlip) return 0;
      if (explicitInsetPx !== undefined) {
        return Number.isFinite(explicitInsetPx) ? Math.max(0, explicitInsetPx) : 0;
      }
      const candidate = liveBottomInsetPxRef.current;
      if (candidate > 0.5) return candidate;
      if (!getInitialBottomInset && mobileSheetSnap !== 'collapsed') {
        const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
        const halfHeight = Math.max(96, Math.min(Math.round(vh * 0.48), 440));
        return Math.max(0, halfHeight - 48);
      }
      return 0;
    },
    [getInitialBottomInset, isMobileSheetFlip, mobileSheetSnap],
  );

  const measureStageMetrics = useCallback(() => {
    const host = plotStageHostRef.current;
    const inner = plotInnerStageRef.current;
    if (host) {
      const hostRect = host.getBoundingClientRect();
      if (hostRect.width > 0 && hostRect.height > 0) {
        if (inner) {
          const innerRect = inner.getBoundingClientRect();
          if (innerRect.width > 0 && innerRect.height > 0) {
            stageMetricsRef.current = {
              hostWidth: hostRect.width,
              hostHeight: hostRect.height,
              innerTopOffset: innerRect.top - hostRect.top,
              innerWidth: innerRect.width,
              innerHeight: innerRect.height,
            };
            return;
          }
        }
        const padBottom = isMobileSheetFlip ? 8 : 48;
        const padSide = isMobileSheetFlip ? 8 : 16;
        const padTop = isMobileSheetFlip ? 8 : 10;
        stageMetricsRef.current = {
          hostWidth: hostRect.width,
          hostHeight: hostRect.height,
          innerTopOffset: padTop,
          innerWidth: Math.max(160, hostRect.width - padSide * 2),
          innerHeight: Math.max(120, hostRect.height - padTop - padBottom),
        };
      }
    }
  }, [isMobileSheetFlip]);

  const computeCurrentStageMetrics = useCallback(
    (explicitInsetPx?: number) => {
      const insetPx = resolveEffectiveSheetInsetPx(explicitInsetPx);
      const metrics = stageMetricsRef.current;
      return computeMobilePlotStageMetrics({
        isPortraitMobile: isMobileSheetFlip,
        aspectRatioPreset: aspectRatioPresetRef.current,
        extraSheetInsetPx: insetPx,
        isHudHiddenForSheet: hideHudForMobileSheet,
        hostWidthPx: metrics.hostWidth,
        hostHeightPx: metrics.hostHeight,
        innerTopOffsetPx: metrics.innerTopOffset,
        innerWidthPx: metrics.innerWidth,
        innerHeightPx: metrics.innerHeight,
        viewBox: latestViewBoxRef.current,
      });
    },
    [hideHudForMobileSheet, isMobileSheetFlip, resolveEffectiveSheetInsetPx],
  );

  const cancelActiveFlipAnimation = useCallback(() => {
    const anim = activeFlipAnimationRef.current;
    if (anim) {
      activeFlipAnimationRef.current = null;
      try {
        anim.cancel();
      } catch {
        // Ignore cancellation error on completed or synthetic Animation objects
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelActiveFlipAnimation();
    };
  }, [cancelActiveFlipAnimation]);

  // Desktop-only DOM reset: guarantees transform is always 'none' and cancels any residual animation
  const applyDesktopStageResetToDom = useCallback(() => {
    cancelActiveFlipAnimation();
    pendingMobileFlipRef.current = null;

    const svgEl = plotSvgRef.current;
    if (svgEl) {
      svgEl.style.transition = '';
      svgEl.style.transform = 'none';
      svgEl.setAttribute('data-mobile-reframed', 'false');
    }

    const hudEl = hudFloatingWrapperRef.current;
    if (hudEl) {
      hudEl.style.transitionDuration = '0ms';
      hudEl.style.opacity = '1.000';
      hudEl.style.transform = 'translate3d(0px, 0px, 0)';
      hudEl.style.visibility = 'visible';
      hudEl.removeAttribute('aria-hidden');
    }
  }, [cancelActiveFlipAnimation]);

  // Mobile-only DOM transform application: guards against interrupting active WAAPI FLIP unless forced
  const applyMobileStageTransformToDom = useCallback(
    (
      explicitInsetPx?: number,
      options?: { readonly forceCancelAnimation?: boolean },
    ) => {
      if (options?.forceCancelAnimation) {
        cancelActiveFlipAnimation();
      }
      const stageResult = computeCurrentStageMetrics(explicitInsetPx);

      const svgEl = plotSvgRef.current;
      if (svgEl && activeFlipAnimationRef.current === null) {
        svgEl.style.transition = '';
        svgEl.style.transform = stageResult.plotTransformCss;
        svgEl.setAttribute(
          'data-mobile-reframed',
          stageResult.active ? 'true' : 'false',
        );
      }

      const hudEl = hudFloatingWrapperRef.current;
      if (hudEl) {
        hudEl.style.transitionDuration = '0ms';
        hudEl.style.opacity = stageResult.hudOpacity.toFixed(3);
        hudEl.style.transform = stageResult.hudTransformCss;
        hudEl.style.visibility = stageResult.hudHidden ? 'hidden' : 'visible';
        if (stageResult.hudHidden) {
          hudEl.setAttribute('aria-hidden', 'true');
        } else {
          hudEl.removeAttribute('aria-hidden');
        }
      }
      return stageResult;
    },
    [cancelActiveFlipAnimation, computeCurrentStageMetrics],
  );

  const syncPreviewContainerSize = useCallback(
    (
      explicitInsetPx?: number,
      options?: {
        readonly flush?: boolean;
        readonly force?: boolean;
        readonly skipFlipSnapshot?: boolean;
      },
    ): boolean => {
      if (!plotStageHostRef.current) return false;

      let availW: number;
      let availH: number;
      if (!isMobileSheetFlip) {
        // Pipeline A (desktop-resize): directly use measured inner stage dimensions
        availW = Math.round(stageMetricsRef.current.innerWidth);
        availH = Math.round(stageMetricsRef.current.innerHeight);
      } else {
        const stageResult = computeCurrentStageMetrics(explicitInsetPx);
        availW = stageResult.availableWidthPx;
        availH = stageResult.availableHeightPx;
      }

      if (availW <= 0 || availH <= 0) return false;

      const prev = lastCommittedContainerSizeRef.current;
      if (
        !options?.force &&
        prev &&
        Math.abs(prev.width - availW) < 1 &&
        Math.abs(prev.height - availH) < 1
      ) {
        return false;
      }

      // Pipeline B (mobile-sheet-flip) Auto mode: snapshot pre-commit bounding box for 240ms WAAPI FLIP
      if (
        !options?.skipFlipSnapshot &&
        prev &&
        isMobileSheetFlip &&
        aspectRatioPresetRef.current === 'auto'
      ) {
        const svgEl = plotSvgRef.current;
        if (svgEl) {
          const rect = svgEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            pendingMobileFlipRef.current = {
              firstRect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              },
              prevViewBox: {
                width: latestViewBoxRef.current.width,
                height: latestViewBoxRef.current.height,
              },
            };
          }
        }
      }

      lastCommittedContainerSizeRef.current = { width: availW, height: availH };
      if (options?.flush) {
        flushSync(() => {
          setPreviewContainerSizeRef.current({ width: availW, height: availH });
        });
        return true;
      }
      setPreviewContainerSizeRef.current({ width: availW, height: availH });
      return true;
    },
    [computeCurrentStageMetrics, isMobileSheetFlip],
  );

  // Subscribe to 60fps magnetic sheet visual height updates (strictly Pipeline B mobile-sheet-flip only)
  useEffect(() => {
    if (!registerBottomInsetListener || !isMobileSheetFlip) return;
    registerBottomInsetListener((insetPx: number, phase: 'frame' | 'commit' = 'frame') => {
      liveBottomInsetPxRef.current = insetPx;
      if (phase === 'frame') {
        pendingMobileFlipRef.current = null;
        applyMobileStageTransformToDom(insetPx, { forceCancelAnimation: true });
        return;
      }
      if (phase === 'commit' && aspectRatioPresetRef.current === 'auto') {
        const willRecomputeViewBox = syncPreviewContainerSize(insetPx, { flush: false });
        if (willRecomputeViewBox) {
          return;
        }
      }
      applyMobileStageTransformToDom(insetPx, {
        forceCancelAnimation: insetPx <= 0.5,
      });
    });
    return () => {
      registerBottomInsetListener(null);
    };
  }, [
    registerBottomInsetListener,
    isMobileSheetFlip,
    applyMobileStageTransformToDom,
    syncPreviewContainerSize,
  ]);

  // Synchronously apply desktop reset or mobile stage transform + 240ms WAAPI FLIP morph before paint
  useLayoutEffect(() => {
    const breakpointChanged = prevMobileSheetFlipRef.current !== isMobileSheetFlip;
    const presetChanged = prevAspectRatioPresetRef.current !== aspectRatioPreset;
    prevMobileSheetFlipRef.current = isMobileSheetFlip;
    prevAspectRatioPresetRef.current = aspectRatioPreset;

    if (!isMobileSheetFlip) {
      liveBottomInsetPxRef.current = 0;
      measureStageMetrics();
      applyDesktopStageResetToDom();
      syncPreviewContainerSize(undefined, {
        flush: false,
        force: breakpointChanged || presetChanged,
        skipFlipSnapshot: true,
      });
      return;
    }

    if (getInitialBottomInset) {
      liveBottomInsetPxRef.current = getInitialBottomInset();
    } else if (mobileSheetSnap === 'collapsed') {
      liveBottomInsetPxRef.current = 0;
    }

    measureStageMetrics();
    const targetInset = resolveEffectiveSheetInsetPx();
    const isCollapsedResting = mobileSheetSnap === 'collapsed' && targetInset <= 0.5;

    // Cleanly reset residual WAAPI animation and inline transform/transition on breakpoint or preset switch
    if (breakpointChanged || presetChanged) {
      cancelActiveFlipAnimation();
      pendingMobileFlipRef.current = null;
      applyMobileStageTransformToDom(targetInset, { forceCancelAnimation: true });
      syncPreviewContainerSize(targetInset, {
        flush: false,
        force: true,
        skipFlipSnapshot: true,
      });
      return;
    }

    const willRecomputeViewBox = syncPreviewContainerSize(targetInset, { flush: false });
    if (willRecomputeViewBox) {
      return;
    }

    const pendingFlip = pendingMobileFlipRef.current;
    if (pendingFlip && aspectRatioPresetRef.current === 'auto') {
      pendingMobileFlipRef.current = null;

      // 1. Cancel any previous WAAPI animation and apply final resting transform
      const settledMetrics = applyMobileStageTransformToDom(targetInset, {
        forceCancelAnimation: true,
      });

      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const svgEl = plotSvgRef.current;

      if (!reducedMotion && svgEl && typeof svgEl.animate === 'function') {
        // 2. Measure new resting bounding box
        const lastRect = svgEl.getBoundingClientRect();
        if (lastRect.width > 0 && lastRect.height > 0) {
          const { firstRect } = pendingFlip;
          // 3. Compute center offset (dx, dy) and scale ratio (sx, sy)
          const dx =
            firstRect.left + firstRect.width / 2 - (lastRect.left + lastRect.width / 2);
          const dy =
            firstRect.top + firstRect.height / 2 - (lastRect.top + lastRect.height / 2);
          const sx = firstRect.width / lastRect.width;
          const sy = firstRect.height / lastRect.height;

          // 4. Launch 240ms WAAPI FLIP keyframe morph when delta exceeds perceptual threshold
          if (
            Math.abs(dx) > 1 ||
            Math.abs(dy) > 1 ||
            Math.abs(sx - 1) > 0.015 ||
            Math.abs(sy - 1) > 0.015
          ) {
            const rx = 0;
            const ry = settledMetrics.shiftYPx;
            const rs = settledMetrics.scale;
            try {
              const anim = svgEl.animate(
                [
                  {
                    transform: `translate3d(${rx + dx}px, ${ry + dy}px, 0) scale(${rs * sx}, ${rs * sy})`,
                  },
                  {
                    transform: `translate3d(${rx}px, ${ry}px, 0) scale(${rs}, ${rs})`,
                  },
                ],
                {
                  duration: 240,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'none',
                },
              );
              activeFlipAnimationRef.current = anim;
              const clearRef = () => {
                if (activeFlipAnimationRef.current === anim) {
                  activeFlipAnimationRef.current = null;
                }
                if (!settledMetrics.active && plotSvgRef.current) {
                  plotSvgRef.current.style.transition = '';
                  plotSvgRef.current.style.transform = 'none';
                  plotSvgRef.current.setAttribute('data-mobile-reframed', 'false');
                }
              };
              anim.onfinish = clearRef;
              anim.oncancel = clearRef;
            } catch {
              activeFlipAnimationRef.current = null;
            }
          }
        }
      }
      return;
    }

    // Standard mobile stage update: apply settled transform (retaining 48px HUD clearance at collapsed resting)
    applyMobileStageTransformToDom(targetInset, {
      forceCancelAnimation: isCollapsedResting && activeFlipAnimationRef.current === null,
    });
  }, [
    hasData,
    isMobileSheetFlip,
    mobileSheetSnap,
    hideHudForMobileSheet,
    aspectRatioPreset,
    previewContainerSize?.width,
    previewContainerSize?.height,
    viewBox?.width,
    viewBox?.height,
    getInitialBottomInset,
    measureStageMetrics,
    resolveEffectiveSheetInsetPx,
    cancelActiveFlipAnimation,
    syncPreviewContainerSize,
    applyDesktopStageResetToDom,
    applyMobileStageTransformToDom,
  ]);

  // Track stage container resize via ResizeObserver with strict Pipeline A vs Pipeline B separation
  useEffect(() => {
    const host = plotStageHostRef.current;
    const inner = plotInnerStageRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    measureStageMetrics();
    const observer = new ResizeObserver(() => {
      if (!isMobileSheetFlip) {
        // Pipeline A (desktop-resize):
        // immediate rAF-throttled container size update, transform strictly 'none'
        measureStageMetrics();
        applyDesktopStageResetToDom();
        if (resizeRafRef.current !== null) {
          window.cancelAnimationFrame(resizeRafRef.current);
        }
        resizeRafRef.current = window.requestAnimationFrame(() => {
          resizeRafRef.current = null;
          syncPreviewContainerSize(undefined, {
            flush: false,
            skipFlipSnapshot: true,
          });
        });
        return;
      }

      // Pipeline B (mobile-sheet-flip): guard against interrupting active WAAPI FLIP on <= 1px jitter
      const prevHostW = stageMetricsRef.current.hostWidth;
      const prevHostH = stageMetricsRef.current.hostHeight;
      measureStageMetrics();
      const hostSizeChanged =
        Math.abs(stageMetricsRef.current.hostWidth - prevHostW) > 1 ||
        Math.abs(stageMetricsRef.current.hostHeight - prevHostH) > 1;

      if (activeFlipAnimationRef.current !== null && !hostSizeChanged) {
        return;
      }
      if (hostSizeChanged && activeFlipAnimationRef.current !== null) {
        cancelActiveFlipAnimation();
      }

      const currentInset = resolveEffectiveSheetInsetPx();
      const isCollapsed = mobileSheetSnap === 'collapsed' && currentInset <= 0.5;
      applyMobileStageTransformToDom(currentInset);
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
      }
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = null;
        syncPreviewContainerSize(currentInset, {
          flush: false,
          skipFlipSnapshot: isCollapsed,
        });
      });
    });
    observer.observe(host);
    if (inner) {
      observer.observe(inner);
    }
    return () => {
      observer.disconnect();
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
    };
  }, [
    hasData,
    isMobileSheetFlip,
    mobileSheetSnap,
    measureStageMetrics,
    resolveEffectiveSheetInsetPx,
    applyDesktopStageResetToDom,
    applyMobileStageTransformToDom,
    cancelActiveFlipAnimation,
    syncPreviewContainerSize,
  ]);

  const initialStageTransform = useMemo<InitialStageTransformState>(() => {
    if (!isMobileSheetFlip) {
      return {
        active: false,
        plotTransformCss: 'none',
        hudOpacity: 1,
        hudHidden: false,
        hudTransformCss: 'translate3d(0px, 0px, 0)',
      };
    }
    return computeCurrentStageMetrics();
  }, [computeCurrentStageMetrics, isMobileSheetFlip]);

  return {
    plotStageHostRef,
    plotInnerStageRef,
    plotSvgRef,
    hudFloatingWrapperRef,
    initialStageTransform,
  };
}
