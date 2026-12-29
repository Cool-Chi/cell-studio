import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  computeMagnifierScreenPosition,
  computeMagnifierViewBox,
  type PlotLayoutResult,
} from '../../analysis/electronic';

export type PlotPointerKind = 'mouse' | 'pen' | 'touch';

export interface LoupePointerConfig {
  readonly diameter: number;
  readonly offsetY: number;
  readonly avoidFingerOcclusion: boolean;
}

const LOUPE_ZOOM = 2.5;
const DESKTOP_LOUPE_DIAMETER = 176;
const MOBILE_LOUPE_DIAMETER = 156;
const PEN_LOUPE_OFFSET_Y = -36;
const MOBILE_LOUPE_OFFSET_Y = -104;
const LONG_PRESS_DELAY_MS = 320;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
const TOUCH_DISMISS_TAP_THRESHOLD_PX = 8;

export function resolveLoupePointerConfig(pointerKind: PlotPointerKind): LoupePointerConfig {
  if (pointerKind === 'mouse') {
    return {
      diameter: DESKTOP_LOUPE_DIAMETER,
      offsetY: 0,
      avoidFingerOcclusion: false,
    };
  }
  if (pointerKind === 'pen') {
    return {
      diameter: MOBILE_LOUPE_DIAMETER,
      offsetY: PEN_LOUPE_OFFSET_Y,
      avoidFingerOcclusion: false,
    };
  }
  return {
    diameter: MOBILE_LOUPE_DIAMETER,
    offsetY: MOBILE_LOUPE_OFFSET_Y,
    avoidFingerOcclusion: true,
  };
}

export function shouldDismissTouchCrosshair(
  travelPx: number,
  insidePlotFrame: boolean,
  loupeTriggered: boolean,
): boolean {
  return !loupeTriggered && !insidePlotFrame && travelPx < TOUCH_DISMISS_TAP_THRESHOLD_PX;
}

interface LoupeRenderState {
  readonly svgX: number;
  readonly svgY: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly svgWidth: number;
  readonly svgHeight: number;
  readonly pointerKind: PlotPointerKind;
}

export function clientToSvgCoords(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  viewBoxWidth: number,
  viewBoxHeight: number,
): { readonly x: number; readonly y: number } | null {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof DOMPoint === 'function') {
    try {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        return { x: pt.x, y: pt.y };
      }
    } catch {
      // Fallback to bounding-box scaling below
    }
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: ((clientX - rect.left) / rect.width) * viewBoxWidth,
    y: ((clientY - rect.top) / rect.height) * viewBoxHeight,
  };
}

export function isLegendPointerTarget(target: EventTarget | null): boolean {
  if (!target) return false;
  const el = target as Element;
  if (typeof el.closest === 'function') {
    return el.closest('[data-panel="legend"]') !== null;
  }
  let cursor = target as {
    getAttribute?: (name: string) => string | null;
    parentNode?: unknown;
  } | null;
  while (cursor) {
    if (
      typeof cursor.getAttribute === 'function' &&
      cursor.getAttribute('data-panel') === 'legend'
    ) {
      return true;
    }
    cursor = (cursor.parentNode as typeof cursor) ?? null;
  }
  return false;
}

function isPointInActivePlotFrame(
  svgX: number,
  svgY: number,
  layout: PlotLayoutResult,
): boolean {
  if (layout.bandPanel) {
    const f = layout.bandPanel.frame;
    if (svgX >= f.x && svgX <= f.x + f.width && svgY >= f.y && svgY <= f.y + f.height) {
      return true;
    }
  }
  if (layout.dosPanel) {
    const f = layout.dosPanel.frame;
    if (svgX >= f.x && svgX <= f.x + f.width && svgY >= f.y && svgY <= f.y + f.height) {
      return true;
    }
  }
  return false;
}

export interface UsePlotPointerLoupeOptions {
  readonly layout: PlotLayoutResult;
  readonly plotSvgRef?: MutableRefObject<SVGSVGElement | null>;
  readonly onPointerSvgMove: (svgX: number, svgY: number) => void;
  readonly onPointerSvgLeave: () => void;
  readonly onLoupeActiveChange: (active: boolean) => void;
}

/**
 * Mouse / pen / touch crosshair pointer controller and viewport-fixed 2.5x circular
 * vector magnifier loupe state machine for ElectronicSvgPlot.
 */
export function usePlotPointerLoupe({
  layout,
  plotSvgRef,
  onPointerSvgMove,
  onPointerSvgLeave,
  onLoupeActiveChange,
}: UsePlotPointerLoupeOptions) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [loupe, setLoupe] = useState<LoupeRenderState | null>(null);

  const setSvgElementRef = useCallback(
    (node: SVGSVGElement | null) => {
      svgRef.current = node;
      if (plotSvgRef) {
        plotSvgRef.current = node;
      }
    },
    [plotSvgRef],
  );

  const activeTouchPointerRef = useRef<number | null>(null);
  const activePointerKindRef = useRef<'pen' | 'touch' | null>(null);
  const touchStartClientRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const stageTouchStartRef = useRef<{
    readonly pointerId: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchLoupeActiveRef = useRef<boolean>(false);
  const lastMouseClientRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const shiftHeldRef = useRef<boolean>(false);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const dismissLoupe = useCallback(() => {
    touchLoupeActiveRef.current = false;
    setLoupe((prev) => (prev === null ? prev : null));
  }, []);

  const cancelPointerInteractions = useCallback(() => {
    activeTouchPointerRef.current = null;
    activePointerKindRef.current = null;
    touchStartClientRef.current = null;
    stageTouchStartRef.current = null;
    clearLongPressTimer();
    dismissLoupe();
    onPointerSvgLeave();
  }, [clearLongPressTimer, dismissLoupe, onPointerSvgLeave]);

  useEffect(() => {
    onLoupeActiveChange(loupe !== null);
  }, [loupe, onLoupeActiveChange]);

  useEffect(() => {
    return () => {
      clearLongPressTimer();
      onLoupeActiveChange(false);
    };
  }, [clearLongPressTimer, onLoupeActiveChange]);

  const computeLoupeFromClient = useCallback(
    (clientX: number, clientY: number, pointerKind: PlotPointerKind): LoupeRenderState | null => {
      const svg = svgRef.current;
      const currentLayout = layoutRef.current;
      if (!svg) return null;

      const svgCoords = clientToSvgCoords(
        svg,
        clientX,
        clientY,
        currentLayout.viewBox.width,
        currentLayout.viewBox.height,
      );
      if (!svgCoords || !isPointInActivePlotFrame(svgCoords.x, svgCoords.y, currentLayout)) {
        return null;
      }

      const svgRect = svg.getBoundingClientRect();
      if (svgRect.width <= 0 || svgRect.height <= 0) {
        return null;
      }

      const viewportWidth =
        typeof window !== 'undefined' && window.innerWidth > 0
          ? window.innerWidth
          : Math.max(320, Math.round(svgRect.right + 16));
      const viewportHeight =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerHeight
          : Math.max(480, Math.round(svgRect.bottom + 16));

      return {
        svgX: svgCoords.x,
        svgY: svgCoords.y,
        clientX,
        clientY,
        viewportWidth,
        viewportHeight,
        svgWidth: svgRect.width,
        svgHeight: svgRect.height,
        pointerKind,
      };
    },
    [],
  );

  // Desktop Shift-hold listener (instant activation while hovering inside plot frame)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Shift') return;
      shiftHeldRef.current = true;
      const last = lastMouseClientRef.current;
      if (!last) return;
      const nextLoupe = computeLoupeFromClient(last.x, last.y, 'mouse');
      if (nextLoupe) {
        onPointerSvgLeave();
        setLoupe(nextLoupe);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key !== 'Shift') return;
      shiftHeldRef.current = false;
      setLoupe((prev) => (prev && prev.pointerKind === 'mouse' ? null : prev));
    };

    const handleBlur = () => {
      shiftHeldRef.current = false;
      clearLongPressTimer();
      dismissLoupe();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [clearLongPressTimer, computeLoupeFromClient, dismissLoupe, onPointerSvgLeave]);

  const emitCrosshairFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const coords = clientToSvgCoords(
        svg,
        clientX,
        clientY,
        layout.viewBox.width,
        layout.viewBox.height,
      );
      if (coords) {
        onPointerSvgMove(coords.x, coords.y);
      }
    },
    [layout.viewBox.height, layout.viewBox.width, onPointerSvgMove],
  );

  const isClientInsidePlotFrame = useCallback((clientX: number, clientY: number): boolean => {
    const svg = svgRef.current;
    const currentLayout = layoutRef.current;
    if (!svg) return false;
    const coords = clientToSvgCoords(
      svg,
      clientX,
      clientY,
      currentLayout.viewBox.width,
      currentLayout.viewBox.height,
    );
    return coords !== null && isPointInActivePlotFrame(coords.x, coords.y, currentLayout);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (isLegendPointerTarget(event.target)) {
      cancelPointerInteractions();
      return;
    }
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      const pointerKind: 'pen' | 'touch' = event.pointerType === 'pen' ? 'pen' : 'touch';
      activeTouchPointerRef.current = event.pointerId;
      activePointerKindRef.current = pointerKind;
      touchStartClientRef.current = { x: event.clientX, y: event.clientY };
      touchLoupeActiveRef.current = false;
      clearLongPressTimer();

      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure on synthetic events
      }

      const startX = event.clientX;
      const startY = event.clientY;
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        if (activeTouchPointerRef.current !== event.pointerId) return;
        const nextLoupe = computeLoupeFromClient(startX, startY, pointerKind);
        if (nextLoupe) {
          touchLoupeActiveRef.current = true;
          onPointerSvgLeave();
          setLoupe(nextLoupe);
        }
      }, LONG_PRESS_DELAY_MS);

      if (pointerKind === 'pen' || isClientInsidePlotFrame(event.clientX, event.clientY)) {
        emitCrosshairFromClient(event.clientX, event.clientY);
      }
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse' && isLegendPointerTarget(event.target)) {
      return;
    }
    if (event.pointerType === 'mouse') {
      lastMouseClientRef.current = { x: event.clientX, y: event.clientY };
      shiftHeldRef.current = event.shiftKey;

      if (event.shiftKey) {
        const nextLoupe = computeLoupeFromClient(event.clientX, event.clientY, 'mouse');
        if (nextLoupe) {
          onPointerSvgLeave();
          setLoupe(nextLoupe);
        } else {
          setLoupe((prev) => (prev && prev.pointerKind === 'mouse' ? null : prev));
        }
        return;
      }

      if (loupe && loupe.pointerKind === 'mouse') {
        setLoupe(null);
      }
      emitCrosshairFromClient(event.clientX, event.clientY);
      return;
    }

    if (event.pointerType === 'pen') {
      if (activeTouchPointerRef.current === event.pointerId) {
        if (touchLoupeActiveRef.current) {
          const nextLoupe = computeLoupeFromClient(event.clientX, event.clientY, 'pen');
          if (nextLoupe) {
            setLoupe(nextLoupe);
          }
          return;
        }

        const start = touchStartClientRef.current;
        if (start && longPressTimerRef.current !== null) {
          const dist = Math.hypot(event.clientX - start.x, event.clientY - start.y);
          if (dist > LONG_PRESS_MOVE_TOLERANCE_PX) {
            clearLongPressTimer();
          }
        }
      }
      // Stylus hover and drag both update the crosshair readout in real time
      emitCrosshairFromClient(event.clientX, event.clientY);
      return;
    }

    if (activeTouchPointerRef.current === event.pointerId) {
      if (touchLoupeActiveRef.current) {
        const nextLoupe = computeLoupeFromClient(event.clientX, event.clientY, 'touch');
        if (nextLoupe) {
          setLoupe(nextLoupe);
        }
        return;
      }

      const start = touchStartClientRef.current;
      if (start && longPressTimerRef.current !== null) {
        const dist = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (dist > LONG_PRESS_MOVE_TOLERANCE_PX) {
          clearLongPressTimer();
        }
      }
      emitCrosshairFromClient(event.clientX, event.clientY);
    }
  };

  const handlePointerUpOrCancel = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activeTouchPointerRef.current === event.pointerId) {
      const start = touchStartClientRef.current;
      const pointerKind = activePointerKindRef.current;
      const wasLoupeActive = touchLoupeActiveRef.current;

      activeTouchPointerRef.current = null;
      activePointerKindRef.current = null;
      touchStartClientRef.current = null;
      clearLongPressTimer();
      if (wasLoupeActive) {
        dismissLoupe();
      }
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore capture release failure
      }

      if (event.type === 'pointerup' && pointerKind === 'touch' && start) {
        const travelPx = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        const insideFrame = isClientInsidePlotFrame(event.clientX, event.clientY);
        if (shouldDismissTouchCrosshair(travelPx, insideFrame, wasLoupeActive)) {
          onPointerSvgLeave();
        }
      }
    }
  };

  const handlePointerLeave = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'touch') {
      // Preserve touch crosshair after finger lift; blank-area taps dismiss it explicitly.
      return;
    }
    lastMouseClientRef.current = null;
    activeTouchPointerRef.current = null;
    activePointerKindRef.current = null;
    clearLongPressTimer();
    dismissLoupe();
    onPointerSvgLeave();
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    if (isLegendPointerTarget(event.target)) return;
    if (svgRef.current && svgRef.current.contains(event.target as Node)) return;
    stageTouchStartRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };

  const handleStagePointerUpOrCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = stageTouchStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    stageTouchStartRef.current = null;
    if (event.type !== 'pointerup' || event.pointerType !== 'touch') return;
    const travelPx = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (shouldDismissTouchCrosshair(travelPx, false, false)) {
      onPointerSvgLeave();
    }
  };

  const loupeMetrics = useMemo(() => {
    if (!loupe) return null;
    const config = resolveLoupePointerConfig(loupe.pointerKind);
    const magVb = computeMagnifierViewBox(
      loupe.svgX,
      loupe.svgY,
      layout.viewBox,
      loupe.svgWidth,
      loupe.svgHeight,
      config.diameter,
      LOUPE_ZOOM,
    );
    const screenPos = computeMagnifierScreenPosition(
      loupe.clientX,
      loupe.clientY,
      loupe.viewportWidth,
      loupe.viewportHeight,
      config.diameter,
      config.offsetY,
      8,
      config.avoidFingerOcclusion,
    );
    return { diameter: config.diameter, magVb, screenPos };
  }, [loupe, layout.viewBox]);

  return {
    loupeActive: loupe !== null,
    loupeMetrics,
    setSvgElementRef,
    cancelPointerInteractions,
    handlePointerDown,
    handlePointerMove,
    handlePointerUpOrCancel,
    handlePointerLeave,
    handleStagePointerDown,
    handleStagePointerUpOrCancel,
  };
}
