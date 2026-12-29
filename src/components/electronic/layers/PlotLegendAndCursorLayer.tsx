import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  PlotCrosshairHit,
  PlotLayoutResult,
  PlotLegendPosition,
} from '../../../analysis/electronic';
import { clampLegendDragOffset } from '../legendDragMath';
import { clientToSvgCoords } from '../usePlotPointerLoupe';

export interface PlotLegendSvgLayerProps {
  readonly legend: PlotLayoutResult['legend'];
  readonly legendBounds?: PlotLayoutResult['legendBounds'];
  readonly viewBox?: PlotLayoutResult['viewBox'];
  readonly colors: PlotLayoutResult['colors'];
  readonly fonts: PlotLayoutResult['fonts'];
  readonly interactive?: boolean;
  readonly onLegendDragStart?: () => void;
  readonly onLegendCommitPosition?: (position: PlotLegendPosition) => void;
}

interface ActiveLegendDrag {
  readonly pointerId: number;
  readonly svg: SVGSVGElement;
  readonly startSvgX: number;
  readonly startSvgY: number;
  lastDx: number;
  lastDy: number;
  lastPosition: PlotLegendPosition;
  moved: boolean;
}

function findOwnerSvgElement(el: SVGGElement): SVGSVGElement | null {
  if (el.ownerSVGElement) return el.ownerSVGElement;
  let cursor: Node | null = el.parentNode;
  while (cursor) {
    if (
      typeof (cursor as Element).tagName === 'string' &&
      (cursor as Element).tagName.toLowerCase() === 'svg'
    ) {
      return cursor as unknown as SVGSVGElement;
    }
    cursor = cursor.parentNode;
  }
  return null;
}

/**
 * Memoized SVG Legend box rendered inside the pure ElectronicPlotScene.
 * On the primary live stage (`interactive === true`), supports zero-rerender drag
 * via direct DOM ref `transform` updates (ADR-015) and window capture listeners
 * without calling `setPointerCapture` on touch pointers (ADR-052).
 * Inside the 2.5x magnifier loupe (`interactive === false`), stays `pointerEvents="none"`.
 */
export const PlotLegendSvgLayer = memo(function PlotLegendSvgLayer({
  legend,
  legendBounds,
  viewBox,
  colors,
  fonts,
  interactive = false,
  onLegendDragStart,
  onLegendCommitPosition,
}: PlotLegendSvgLayerProps) {
  const legendGroupRef = useRef<SVGGElement | null>(null);
  const dragRef = useRef<ActiveLegendDrag | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const legendRef = useRef(legend);
  legendRef.current = legend;
  const legendBoundsRef = useRef(legendBounds);
  legendBoundsRef.current = legendBounds;
  const viewBoxRef = useRef(viewBox);
  viewBoxRef.current = viewBox;
  const onCommitRef = useRef(onLegendCommitPosition);
  onCommitRef.current = onLegendCommitPosition;

  const canDrag = Boolean(
    interactive && legendBounds && viewBox && onLegendCommitPosition,
  );

  useLayoutEffect(() => {
    if (!dragRef.current && legendGroupRef.current) {
      legendGroupRef.current.removeAttribute('transform');
    }
  }, [legend.x, legend.y]);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
      dragRef.current = null;
    };
  }, []);

  const handleLegendPointerDown = useCallback(
    (event: ReactPointerEvent<SVGGElement>) => {
      if (!canDrag) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      const groupEl = legendGroupRef.current;
      const bounds = legendBoundsRef.current;
      const vb = viewBoxRef.current;
      const svg = groupEl
        ? findOwnerSvgElement(groupEl)
        : findOwnerSvgElement(event.currentTarget);
      if (!groupEl || !bounds || !vb || !svg) return;

      event.stopPropagation();
      event.preventDefault();
      onLegendDragStart?.();

      const startCoords = clientToSvgCoords(
        svg,
        event.clientX,
        event.clientY,
        vb.width,
        vb.height,
      );
      if (!startCoords) return;

      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;

      const initialClamped = clampLegendDragOffset({
        legend: legendRef.current,
        legendBounds: bounds,
        rawDx: 0,
        rawDy: 0,
      });

      const activeDrag: ActiveLegendDrag = {
        pointerId: event.pointerId,
        svg,
        startSvgX: startCoords.x,
        startSvgY: startCoords.y,
        lastDx: 0,
        lastDy: 0,
        lastPosition: initialClamped.position,
        moved: false,
      };
      dragRef.current = activeDrag;

      const teardown = () => {
        window.removeEventListener('pointermove', handleWindowMove, true);
        window.removeEventListener('pointerup', handleWindowUp, true);
        window.removeEventListener('pointercancel', handleWindowCancel, true);
        window.removeEventListener('blur', handleWindowBlur);
        cleanupListenersRef.current = null;
      };

      const finishDrag = (shouldCommit: boolean) => {
        const current = dragRef.current;
        if (!current || current.pointerId !== activeDrag.pointerId) return;
        teardown();
        dragRef.current = null;

        if (shouldCommit && current.moved) {
          if (Math.abs(current.lastDx) < 0.01 && Math.abs(current.lastDy) < 0.01) {
            legendGroupRef.current?.removeAttribute('transform');
          }
          onCommitRef.current?.(current.lastPosition);
        } else {
          legendGroupRef.current?.removeAttribute('transform');
        }
      };

      const handleWindowMove = (moveEvent: PointerEvent) => {
        const current = dragRef.current;
        if (!current || moveEvent.pointerId !== current.pointerId) return;
        const curBounds = legendBoundsRef.current;
        const curVb = viewBoxRef.current;
        if (!curBounds || !curVb) return;

        moveEvent.stopPropagation();
        const coords = clientToSvgCoords(
          current.svg,
          moveEvent.clientX,
          moveEvent.clientY,
          curVb.width,
          curVb.height,
        );
        if (!coords) return;

        const clamped = clampLegendDragOffset({
          legend: legendRef.current,
          legendBounds: curBounds,
          rawDx: coords.x - current.startSvgX,
          rawDy: coords.y - current.startSvgY,
        });
        if (Math.abs(clamped.dx) > 0.25 || Math.abs(clamped.dy) > 0.25) {
          current.moved = true;
        }
        current.lastDx = clamped.dx;
        current.lastDy = clamped.dy;
        current.lastPosition = clamped.position;
        legendGroupRef.current?.setAttribute(
          'transform',
          `translate(${clamped.dx} ${clamped.dy})`,
        );
      };

      const handleWindowUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== activeDrag.pointerId) return;
        upEvent.stopPropagation();
        finishDrag(true);
      };

      const handleWindowCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== activeDrag.pointerId) return;
        cancelEvent.stopPropagation();
        finishDrag(false);
      };

      const handleWindowBlur = () => {
        finishDrag(false);
      };

      window.addEventListener('pointermove', handleWindowMove, true);
      window.addEventListener('pointerup', handleWindowUp, true);
      window.addEventListener('pointercancel', handleWindowCancel, true);
      window.addEventListener('blur', handleWindowBlur);
      cleanupListenersRef.current = teardown;
    },
    [canDrag, onLegendDragStart],
  );

  if (!legend.visible || legend.items.length === 0) {
    return null;
  }

  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));

  return (
    <g
      ref={canDrag ? legendGroupRef : undefined}
      data-panel="legend"
      data-legend-draggable={canDrag ? 'true' : 'false'}
      data-no-drawer-swipe={canDrag ? 'true' : undefined}
      pointerEvents={canDrag ? 'auto' : 'none'}
      onPointerDown={canDrag ? handleLegendPointerDown : undefined}
      className={canDrag ? 'cursor-grab active:cursor-grabbing touch-none' : undefined}
    >
      <rect
        x={legend.x}
        y={legend.y}
        width={legend.width}
        height={legend.height}
        rx={3}
        fill={colors.legendBg}
        fillOpacity={0.92}
        stroke={colors.legendBorder}
        strokeWidth={1}
      />
      {legend.items.map((item, idx) => {
        const cy = legend.y + 6 + (idx + 0.5) * legendRowH;
        return (
          <g key={item.id}>
            {item.kind === 'swatch' ? (
              <rect
                x={legend.x + 10}
                y={cy - 5}
                width={14}
                height={10}
                rx={1.5}
                fill={item.color}
                fillOpacity={0.72}
                stroke={item.color}
                strokeWidth={1}
              />
            ) : (
              <>
                {item.showFillBacking && (
                  <rect
                    x={legend.x + 9}
                    y={cy - 4}
                    width={16}
                    height={8}
                    rx={1}
                    fill={item.color}
                    fillOpacity={0.22}
                    stroke="none"
                  />
                )}
                <line
                  x1={legend.x + 9}
                  y1={cy}
                  x2={legend.x + 25}
                  y2={cy}
                  stroke={item.color}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeDasharray={item.strokeDasharray ?? (item.dashed ? '4 2.5' : undefined)}
                />
              </>
            )}
            <text
              x={legend.x + 31}
              y={cy + fonts.legend * 0.35}
              fontSize={fonts.legend}
              fill={colors.textPrimary}
              className="font-sans"
            >
              {item.label}
            </text>
          </g>
        );
      })}
    </g>
  );
});

export interface PlotCrosshairSvgLayerProps {
  readonly crosshair: PlotCrosshairHit;
  readonly layout: PlotLayoutResult;
}

/**
 * Interactive SVG crosshair guides and snapped-point highlight marker rendered
 * outside ElectronicPlotScene so pointer motion never reconciles curve paths.
 */
export const PlotCrosshairSvgLayer = memo(function PlotCrosshairSvgLayer({
  crosshair,
  layout,
}: PlotCrosshairSvgLayerProps) {
  const { colors, bandPanel, dosPanel } = layout;

  return (
    <g data-panel="crosshair" pointerEvents="none">
      {crosshair.kind === 'band' && bandPanel && (
        <>
          <line
            x1={crosshair.svgX}
            y1={bandPanel.frame.y}
            x2={crosshair.svgX}
            y2={bandPanel.frame.y + bandPanel.frame.height}
            stroke={colors.gapAccent}
            strokeWidth={1}
            strokeDasharray="3 3"
            strokeOpacity={0.85}
          />
          <line
            x1={bandPanel.frame.x}
            y1={crosshair.svgY}
            x2={bandPanel.frame.x + bandPanel.frame.width}
            y2={crosshair.svgY}
            stroke={colors.gapAccent}
            strokeWidth={1}
            strokeDasharray="3 3"
            strokeOpacity={0.85}
          />
          {dosPanel && dosPanel.orientation === 'vertical' && (
            <line
              x1={dosPanel.frame.x}
              y1={crosshair.svgY}
              x2={dosPanel.frame.x + dosPanel.frame.width}
              y2={crosshair.svgY}
              stroke={colors.gapAccent}
              strokeWidth={1}
              strokeDasharray="3 3"
              strokeOpacity={0.55}
            />
          )}
          <circle
            cx={crosshair.svgX}
            cy={crosshair.svgY}
            r={4.5}
            fill={colors.gapAccent}
            stroke={colors.background ?? '#FFFFFF'}
            strokeWidth={1.8}
          />
        </>
      )}

      {crosshair.kind === 'dos' && dosPanel && (
        <>
          {dosPanel.orientation === 'vertical' ? (
            <>
              <line
                x1={dosPanel.frame.x}
                y1={crosshair.svgY}
                x2={dosPanel.frame.x + dosPanel.frame.width}
                y2={crosshair.svgY}
                stroke={colors.gapAccent}
                strokeWidth={1}
                strokeDasharray="3 3"
                strokeOpacity={0.85}
              />
              {bandPanel && (
                <line
                  x1={bandPanel.frame.x}
                  y1={crosshair.svgY}
                  x2={bandPanel.frame.x + bandPanel.frame.width}
                  y2={crosshair.svgY}
                  stroke={colors.gapAccent}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  strokeOpacity={0.55}
                />
              )}
            </>
          ) : (
            <line
              x1={crosshair.svgX}
              y1={dosPanel.frame.y}
              x2={crosshair.svgX}
              y2={dosPanel.frame.y + dosPanel.frame.height}
              stroke={colors.gapAccent}
              strokeWidth={1}
              strokeDasharray="3 3"
              strokeOpacity={0.85}
            />
          )}
          <circle
            cx={crosshair.svgX}
            cy={crosshair.svgY}
            r={4}
            fill={colors.gapAccent}
            stroke={colors.background ?? '#FFFFFF'}
            strokeWidth={1.6}
          />
        </>
      )}
    </g>
  );
});
