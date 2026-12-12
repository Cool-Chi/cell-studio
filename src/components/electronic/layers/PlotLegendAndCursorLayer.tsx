import { memo } from 'react';
import type { PlotCrosshairHit, PlotLayoutResult } from '../../../analysis/electronic';

export interface PlotLegendSvgLayerProps {
  readonly legend: PlotLayoutResult['legend'];
  readonly colors: PlotLayoutResult['colors'];
  readonly fonts: PlotLayoutResult['fonts'];
}

/**
 * Memoized SVG Legend box rendered inside the pure ElectronicPlotScene so both
 * the primary SVG and the 2.5x magnifier loupe share it without hover re-renders.
 */
export const PlotLegendSvgLayer = memo(function PlotLegendSvgLayer({
  legend,
  colors,
  fonts,
}: PlotLegendSvgLayerProps) {
  if (!legend.visible || legend.items.length === 0) {
    return null;
  }

  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));

  return (
    <g data-panel="legend" pointerEvents="none">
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
