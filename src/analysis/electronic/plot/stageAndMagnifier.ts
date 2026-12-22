/**
 * Portrait-mobile stage reframing (48px HUD clearance & monotonic decay)
 * and circular vector magnifier loupe viewBox/screen positioning geometry.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */
import { clamp, fmt2, round2 } from './scalesAndTicks';
import type {
  MagnifierViewBoxResult,
  MobilePlotStageMetricsInput,
  MobilePlotStageMetricsResult,
  MobilePlotStageTransform,
  PlotAspectRatioPreset,
  ResolvedPlotLayoutMode,
} from './types';

export function resolvePlotDimensions(
  resolvedLayout: ResolvedPlotLayoutMode,
  preset: PlotAspectRatioPreset = 'auto',
  containerSize?: { readonly width: number; readonly height: number } | null,
): { readonly width: number; readonly height: number } {
  if (preset === '4:3') {
    return resolvedLayout === 'linked'
      ? { width: 880, height: 660 }
      : { width: 760, height: 570 };
  }
  if (preset === '16:9') {
    return resolvedLayout === 'linked'
      ? { width: 960, height: 540 }
      : { width: 880, height: 495 };
  }

  // 'auto': derive dynamic viewBox matching the preview container aspect ratio
  if (
    containerSize &&
    Number.isFinite(containerSize.width) &&
    Number.isFinite(containerSize.height) &&
    containerSize.width > 0 &&
    containerSize.height > 0
  ) {
    const rawAspect = containerSize.width / containerSize.height;
    const minAspect = 0.45;
    const maxAspect = 2.6;
    const aspect = clamp(rawAspect, minAspect, maxAspect);

    const minW = resolvedLayout === 'linked' ? 580 : 500;
    const minH = 380;
    const maxW = 1120;
    const maxH = 1120;

    let w = containerSize.width;
    let h = w / aspect;

    if (w > maxW) {
      w = maxW;
      h = w / aspect;
    }
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    if (w < minW) {
      w = minW;
      h = w / aspect;
    }
    if (h < minH) {
      h = minH;
      w = h * aspect;
    }

    return {
      width: Math.max(minW, Math.round(w)),
      height: Math.max(minH, Math.round(h)),
    };
  }

  // Safe fallback to 16:9 when container measurement is not yet available
  return resolvedLayout === 'linked'
    ? { width: 960, height: 540 }
    : { width: 880, height: 495 };
}

const MOBILE_STAGE_SAFE_MARGIN_PX = 8;
const MOBILE_HUD_RESERVE_PX = 48;
const MOBILE_HUD_FADE_SPAN_PX = 56;
const MOBILE_HUD_RESERVE_DECAY_SPAN_PX = 72;

/**
 * Pure portrait-mobile stage reframing & HUD clearance solver (ADR-054).
 *
 * Keeps the SVG stage wrapper box-model constant (`p-2`) so switching between
 * `collapsed` and `half` never triggers CSS padding reflows. Reserves `48px`
 * below the plot for the permanently-mounted `position: absolute` HUD bar at
 * `collapsed` (`extraSheetInsetPx = 0`), then linearly decays that reserve to `0`
 * over the first `72px` of sheet rise while fading the HUD to `0` by `56px`.
 * Because `72 > 48`, `bottomOccupancyPx = hudClearancePx + extraSheetInsetPx`
 * is strictly monotonically increasing for all `extraSheetInsetPx >= 0`, preventing
 * any direction reversal or bounce in `availableHeightPx` / `'auto'` `viewBox`.
 */
export function computeMobilePlotStageMetrics(
  input: MobilePlotStageMetricsInput,
): MobilePlotStageMetricsResult {
  const safeHostW = Math.max(
    180,
    Number.isFinite(input.hostWidthPx) && input.hostWidthPx > 0 ? input.hostWidthPx : 390,
  );
  const safeHostH = Math.max(
    180,
    Number.isFinite(input.hostHeightPx) && input.hostHeightPx > 0 ? input.hostHeightPx : 640,
  );
  const innerW = Math.max(
    160,
    Number.isFinite(input.innerWidthPx) && input.innerWidthPx > 0
      ? input.innerWidthPx
      : safeHostW - MOBILE_STAGE_SAFE_MARGIN_PX * 2,
  );
  const innerH = Math.max(
    120,
    Number.isFinite(input.innerHeightPx) && input.innerHeightPx > 0
      ? input.innerHeightPx
      : safeHostH - MOBILE_STAGE_SAFE_MARGIN_PX * 2,
  );

  const safeInset = Number.isFinite(input.extraSheetInsetPx)
    ? Math.max(0, input.extraSheetInsetPx)
    : 0;

  if (!input.isPortraitMobile) {
    return {
      active: false,
      availableWidthPx: Math.max(160, Math.round(innerW)),
      availableHeightPx: Math.max(120, Math.round(innerH)),
      hudClearancePx: 0,
      bottomOccupancyPx: 0,
      scale: 1,
      shiftYPx: 0,
      plotTransformCss: 'none',
      hudOpacity: 1,
      hudHidden: false,
      hudTransformCss: 'translate3d(0px, 0px, 0)',
    };
  }

  const hudFadeProgress =
    input.isHudHiddenForSheet && safeInset <= 0.5
      ? 0
      : clamp(1 - safeInset / MOBILE_HUD_FADE_SPAN_PX, 0, 1);
  const hudReserveProgress =
    input.isHudHiddenForSheet && safeInset <= 0.5
      ? 0
      : clamp(1 - safeInset / MOBILE_HUD_RESERVE_DECAY_SPAN_PX, 0, 1);

  const hudClearancePx = round2(MOBILE_HUD_RESERVE_PX * hudReserveProgress);
  const bottomOccupancyPx = round2(hudClearancePx + safeInset);

  const targetTop = MOBILE_STAGE_SAFE_MARGIN_PX;
  const targetBottom = Math.max(
    targetTop + 80,
    safeHostH - MOBILE_STAGE_SAFE_MARGIN_PX - bottomOccupancyPx,
  );
  const availW = Math.max(160, Math.round(innerW));
  const availHFloat = Math.max(80, targetBottom - targetTop);
  const availableHeightPx = Math.max(80, Math.floor(availHFloat));
  const targetCenterY = (targetTop + targetBottom) * 0.5;

  const vbW = Math.max(1, Number.isFinite(input.viewBox.width) ? input.viewBox.width : 960);
  const vbH = Math.max(1, Number.isFinite(input.viewBox.height) ? input.viewBox.height : 540);
  const ar = Math.max(0.1, vbW / vbH);
  const naturalW = Math.min(innerW, innerH * ar);
  const naturalH = Math.max(1, naturalW / ar);

  const currentCenterY = input.innerTopOffsetPx + innerH * 0.5;
  const shiftYPx = round2(targetCenterY - currentCenterY);
  const rawScale = Math.min(1, availHFloat / naturalH);
  const scale =
    Math.abs(availHFloat - naturalH) <= 1.5 || rawScale >= 0.998
      ? 1
      : Math.round(clamp(rawScale, 0.35, 1) * 10000) / 10000;

  const hudOpacity = Math.round(hudFadeProgress * 1000) / 1000;

  return {
    active: true,
    availableWidthPx: availW,
    availableHeightPx,
    hudClearancePx,
    bottomOccupancyPx,
    scale,
    shiftYPx,
    plotTransformCss: `translate3d(0px, ${shiftYPx}px, 0) scale(${scale})`,
    hudOpacity,
    hudHidden: hudOpacity <= 0.01,
    hudTransformCss: `translate3d(0px, ${round2(-safeInset)}px, 0)`,
  };
}

/**
 * Compute GPU-composited upward translation (`translate3d`) and scale-to-fit
 * (`scale`) for the electronic plot stage and bottom-edge floating HUD when the
 * portrait mobile bottom sheet expands toward `half` state.
 */
export function computeMobilePlotStageTransform(input: {
  readonly isPortraitMobile: boolean;
  readonly sheetInsetPx: number;
  readonly stageWidthPx: number;
  readonly stageHeightPx: number;
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly hudReservedPx?: number;
}): MobilePlotStageTransform {
  if (
    !input.isPortraitMobile ||
    !Number.isFinite(input.sheetInsetPx) ||
    input.sheetInsetPx <= 0.5
  ) {
    return {
      active: false,
      shiftY: 0,
      scale: 1,
      hudShiftY: 0,
      plotTransformCss: 'none',
      hudTransformCss: 'translate3d(0px, 0px, 0)',
    };
  }

  const hudReserved = Math.max(0, input.hudReservedPx ?? 44);
  const stageW = Math.max(220, input.stageWidthPx > 0 ? input.stageWidthPx : 374);
  const stageH = Math.max(240, input.stageHeightPx > 0 ? input.stageHeightPx : 640);
  const basePlotH = Math.max(140, stageH - hudReserved);

  const maxInset = Math.max(0, basePlotH - 110);
  const effectiveInset = clamp(input.sheetInsetPx, 0, maxInset);
  const availPlotH = Math.max(104, basePlotH - effectiveInset);

  const vbW = Math.max(1, input.viewBox.width);
  const vbH = Math.max(1, input.viewBox.height);
  const baseScale = Math.min(stageW / vbW, basePlotH / vbH);
  const naturalPlotH = Math.max(1, vbH * baseScale);

  const targetH = Math.max(96, availPlotH - 8);
  const fitScale = targetH / naturalPlotH;
  const comfortScale =
    1 - Math.min(0.12, (effectiveInset / Math.max(1, basePlotH)) * 0.18);
  const rawScale = Math.min(comfortScale, fitScale);
  const scale = Math.round(clamp(rawScale, 0.52, 1) * 10000) / 10000;

  const shiftY = round2(-effectiveInset * 0.5);
  const hudShiftY = round2(-effectiveInset);

  return {
    active: true,
    shiftY,
    scale,
    hudShiftY,
    plotTransformCss: `translate3d(0px, ${fmt2(shiftY)}px, 0) scale(${scale})`,
    hudTransformCss: `translate3d(0px, ${fmt2(hudShiftY)}px, 0)`,
  };
}

/**
 * Compute cropped SVG viewBox centered precisely on (focusSvgX, focusSvgY)
 * for a circular vector Magnifier Loupe at exact visual zoom factor (default 2.5x).
 */
export function computeMagnifierViewBox(
  focusSvgX: number,
  focusSvgY: number,
  plotViewBox: { readonly width: number; readonly height: number },
  renderedWidthPx: number,
  renderedHeightPx: number,
  lensDiameterPx: number,
  zoom = 2.5,
): MagnifierViewBoxResult {
  const safeZoom = Math.max(1.2, zoom);
  const safeLens = Math.max(64, lensDiameterPx);
  const safeRenderW = Math.max(1, renderedWidthPx);
  const safeRenderH = Math.max(1, renderedHeightPx);

  // SVG preserveAspectRatio="xMidYMid meet" uses uniform scale = min(renderW/vbW, renderH/vbH)
  const pxPerSvgUnit = Math.min(
    safeRenderW / Math.max(1, plotViewBox.width),
    safeRenderH / Math.max(1, plotViewBox.height),
  );
  const svgUnitsPerPx = pxPerSvgUnit > 1e-6 ? 1 / pxPerSvgUnit : 1;

  const width = round2((safeLens * svgUnitsPerPx) / safeZoom);
  const height = round2((safeLens * svgUnitsPerPx) / safeZoom);
  const x = round2(focusSvgX - width * 0.5);
  const y = round2(focusSvgY - height * 0.5);

  return {
    x,
    y,
    width,
    height,
    viewBoxAttr: `${fmt2(x)} ${fmt2(y)} ${fmt2(width)} ${fmt2(height)}`,
  };
}

/**
 * Compute clamped top-left viewport coordinates for the circular Magnifier Loupe:
 * - Desktop (`isTouch = false`): centered on pointer and clamped within `[edgeMargin, viewport - edgeMargin]`.
 * - Mobile touch (`isTouch = true`): defaults to directly above the finger (`centerY = fingerY - (radius + 26)`).
 *   When top viewport space is insufficient (`fingerY - (radius + 26) - radius < edgeMargin`),
 *   never pushes the loupe down onto the finger; instead dodges laterally to the opposite
 *   horizontal side (`fingerX < viewportWidth / 2` -> right `+ (radius + 34)`, else left `- (radius + 34)`)
 *   and aligns `centerY` with `fingerY` clamped within `[edgeMargin + radius, viewportHeight - edgeMargin - radius]`,
 *   guaranteeing center-to-finger distance > `radius + 24px` with zero occlusion.
 */
export function computeMagnifierScreenPosition(
  pointerX: number,
  pointerY: number,
  viewportWidth: number,
  viewportHeight: number,
  lensDiameterPx: number,
  offsetY = 0,
  edgeMargin = 8,
  isTouch: boolean = offsetY < 0,
): { readonly left: number; readonly top: number } {
  const radius = lensDiameterPx * 0.5;
  const minCenterX = edgeMargin + radius;
  const maxCenterX = Math.max(minCenterX, viewportWidth - edgeMargin - radius);
  const minCenterY = edgeMargin + radius;
  const maxCenterY = Math.max(minCenterY, viewportHeight - edgeMargin - radius);

  if (!isTouch) {
    const centerX = clamp(pointerX, minCenterX, maxCenterX);
    const centerY = clamp(pointerY + offsetY, minCenterY, maxCenterY);
    return {
      left: round2(centerX - radius),
      top: round2(centerY - radius),
    };
  }

  const aboveCenterY = pointerY - (radius + 26);
  if (aboveCenterY - radius >= edgeMargin) {
    const centerX = clamp(pointerX, minCenterX, maxCenterX);
    const centerY = clamp(aboveCenterY, minCenterY, maxCenterY);
    return {
      left: round2(centerX - radius),
      top: round2(centerY - radius),
    };
  }

  // Top viewport space insufficient -> dodge laterally to opposite horizontal side
  const lateralOffset = radius + 34;
  const targetCenterX =
    pointerX < viewportWidth * 0.5 ? pointerX + lateralOffset : pointerX - lateralOffset;
  const centerX = clamp(targetCenterX, minCenterX, maxCenterX);
  const centerY = clamp(pointerY, minCenterY, maxCenterY);

  return {
    left: round2(centerX - radius),
    top: round2(centerY - radius),
  };
}
