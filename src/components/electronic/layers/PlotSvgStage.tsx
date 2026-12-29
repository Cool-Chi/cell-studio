import { memo, type MutableRefObject } from 'react';
import type {
  PlotCrosshairHit,
  PlotLayoutResult,
  PlotLegendPosition,
} from '../../../analysis/electronic';
import { usePlotPointerLoupe } from '../usePlotPointerLoupe';
import { PlotBandSvgLayer } from './PlotBandSvgLayer';
import { PlotDosSvgLayer } from './PlotDosSvgLayer';
import {
  PlotCrosshairSvgLayer,
  PlotLegendSvgLayer,
} from './PlotLegendAndCursorLayer';
import { PlotLoupeOverlay } from './PlotLoupeOverlay';

interface ElectronicPlotSceneProps {
  readonly layout: PlotLayoutResult;
  /** Unique prefix (`"live"` or `"loupe"`) so `<clipPath>` and `<marker>` IDs never collide. */
  readonly clipPrefix: string;
  readonly onLegendDragStart?: () => void;
  readonly onLegendCommitPosition?: (position: PlotLegendPosition) => void;
}

/**
 * Memoized pure SVG scene interior shared between the primary plot and the circular 2.5x
 * vector magnifier loupe. Intentionally omits crosshair props so hovering never reconciles curves.
 */
export const ElectronicPlotScene = memo(function ElectronicPlotScene({
  layout,
  clipPrefix,
  onLegendDragStart,
  onLegendCommitPosition,
}: ElectronicPlotSceneProps) {
  const { viewBox, colors, fonts, bandPanel, dosPanel, legend, legendBounds, axisBreak } = layout;
  const isLegendInteractive = clipPrefix === 'live' && Boolean(onLegendCommitPosition);
  const bandClipId = bandPanel ? `${clipPrefix}-${bandPanel.clipId}` : '';
  const bandOuterClipId = bandPanel ? `${clipPrefix}-${bandPanel.outerClipId}` : '';
  const dosClipId = dosPanel ? `${clipPrefix}-${dosPanel.clipId}` : '';
  const gapArrowId = `${clipPrefix}-gap-arrow`;

  return (
    <>
      <defs>
        {bandPanel && (
          <>
            <clipPath id={bandClipId}>
              {bandPanel.clipRects.map((rect, idx) => (
                <rect
                  key={`bc-${idx}`}
                  x={rect.x}
                  y={rect.y}
                  width={rect.width}
                  height={rect.height}
                />
              ))}
            </clipPath>
            <clipPath id={bandOuterClipId}>
              <rect
                x={bandPanel.frame.x}
                y={bandPanel.frame.y}
                width={bandPanel.frame.width}
                height={bandPanel.frame.height}
              />
            </clipPath>
          </>
        )}
        {dosPanel && (
          <clipPath id={dosClipId}>
            {dosPanel.clipRects.map((rect, idx) => (
              <rect
                key={`dc-${idx}`}
                x={rect.x}
                y={rect.y}
                width={rect.width}
                height={rect.height}
              />
            ))}
          </clipPath>
        )}
        <marker
          id={gapArrowId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={colors.gapAccent} />
        </marker>
      </defs>

      {/* Background */}
      {colors.background !== null && (
        <rect
          x={0}
          y={0}
          width={viewBox.width}
          height={viewBox.height}
          fill={colors.background}
        />
      )}

      {bandPanel && (
        <PlotBandSvgLayer
          bandPanel={bandPanel}
          axisBreak={axisBreak}
          colors={colors}
          fonts={fonts}
          bandClipId={bandClipId}
          bandOuterClipId={bandOuterClipId}
          gapArrowId={gapArrowId}
        />
      )}

      {dosPanel && (
        <PlotDosSvgLayer
          dosPanel={dosPanel}
          axisBreak={axisBreak}
          colors={colors}
          fonts={fonts}
          dosClipId={dosClipId}
        />
      )}

      <PlotLegendSvgLayer
        legend={legend}
        legendBounds={isLegendInteractive ? legendBounds : undefined}
        viewBox={isLegendInteractive ? viewBox : undefined}
        colors={colors}
        fonts={fonts}
        interactive={isLegendInteractive}
        onLegendDragStart={isLegendInteractive ? onLegendDragStart : undefined}
        onLegendCommitPosition={isLegendInteractive ? onLegendCommitPosition : undefined}
      />
    </>
  );
});

export interface PlotSvgStageProps {
  readonly layout: PlotLayoutResult;
  readonly crosshair: PlotCrosshairHit | null;
  readonly ariaLabel: string;
  readonly loupeAriaLabel: string;
  readonly plotSvgRef?: MutableRefObject<SVGSVGElement | null>;
  readonly initialPlotTransformCss?: string;
  readonly isMobileReframed?: boolean;
  readonly onPointerSvgMove: (svgX: number, svgY: number) => void;
  readonly onPointerSvgLeave: () => void;
  readonly onLoupeActiveChange: (active: boolean) => void;
  readonly onLegendCommitPosition?: (position: PlotLegendPosition) => void;
}

/**
 * Interactive SVG stage wiring mouse / pen / touch pointer handling,
 * the live plot SVG with crosshair overlay, and the 2.5x vector loupe overlay.
 */
export const PlotSvgStage = memo(function PlotSvgStage({
  layout,
  crosshair,
  ariaLabel,
  loupeAriaLabel,
  plotSvgRef,
  initialPlotTransformCss,
  isMobileReframed = false,
  onPointerSvgMove,
  onPointerSvgLeave,
  onLoupeActiveChange,
  onLegendCommitPosition,
}: PlotSvgStageProps) {
  const {
    loupeActive,
    loupeMetrics,
    setSvgElementRef,
    cancelPointerInteractions,
    handlePointerDown,
    handlePointerMove,
    handlePointerUpOrCancel,
    handlePointerLeave,
    handleStagePointerDown,
    handleStagePointerUpOrCancel,
  } = usePlotPointerLoupe({
    layout,
    plotSvgRef,
    onPointerSvgMove,
    onPointerSvgLeave,
    onLoupeActiveChange,
  });

  const { viewBox } = layout;
  const aspectRatio = viewBox.width / Math.max(1, viewBox.height);

  return (
    <div
      onPointerDown={handleStagePointerDown}
      onPointerUp={handleStagePointerUpOrCancel}
      onPointerCancel={handleStagePointerUpOrCancel}
      onContextMenu={(e) => e.preventDefault()}
      className="relative flex h-full w-full min-h-0 min-w-0 select-none items-center justify-center [-webkit-touch-callout:none]"
    >
      <div className="flex h-full w-full min-h-0 min-w-0 items-center justify-center overflow-hidden [container-type:size]">
        <svg
          ref={setSvgElementRef}
          viewBox={`0 0 ${viewBox.width} ${viewBox.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={ariaLabel}
          data-testid="electronic-plot-svg"
          data-mobile-reframed={isMobileReframed ? 'true' : 'false'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onPointerLeave={handlePointerLeave}
          style={{
            width: `min(100cqw, calc(100cqh * ${aspectRatio}))`,
            height: `min(100cqh, calc(100cqw / ${aspectRatio}))`,
            transform: initialPlotTransformCss,
            transformOrigin: 'center center',
          }}
          className="block max-h-full max-w-full touch-none select-none [-webkit-touch-callout:none]"
        >
          {/* Memoized Pure Plot Scene (never re-renders on crosshair hover) */}
          <ElectronicPlotScene
            layout={layout}
            clipPrefix="live"
            onLegendDragStart={cancelPointerInteractions}
            onLegendCommitPosition={onLegendCommitPosition}
          />

          {/* Interactive Crosshair Overlay (hidden while magnifier loupe is active) */}
          {crosshair && !loupeActive && (
            <PlotCrosshairSvgLayer crosshair={crosshair} layout={layout} />
          )}
        </svg>
      </div>

      {/* Circular 2.5x Lossless Vector Magnifier Loupe */}
      {loupeMetrics && (
        <PlotLoupeOverlay loupeMetrics={loupeMetrics} loupeAriaLabel={loupeAriaLabel}>
          <ElectronicPlotScene layout={layout} clipPrefix="loupe" />
        </PlotLoupeOverlay>
      )}
    </div>
  );
});
