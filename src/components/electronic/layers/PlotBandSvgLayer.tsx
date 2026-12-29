import { memo } from 'react';
import type { PlotLayoutResult } from '../../../analysis/electronic';
import { SvgAxisTitleContent } from './SvgAxisTitleContent';

const MAJOR_TICK_LEN = 6;
const MINOR_TICK_LEN = 3.5;

export interface PlotBandSvgLayerProps {
  readonly bandPanel: NonNullable<PlotLayoutResult['bandPanel']>;
  readonly axisBreak: PlotLayoutResult['axisBreak'];
  readonly colors: PlotLayoutResult['colors'];
  readonly fonts: PlotLayoutResult['fonts'];
  readonly bandClipId: string;
  readonly bandOuterClipId: string;
  readonly gapArrowId: string;
}

/**
 * Memoized Band Structure SVG panel: high-symmetry guides, Fermi reference,
 * fatband ribbons, batched plain & Colorline band curves, band gap annotation,
 * 4-side frame, axis break markers, ticks, and axis title.
 */
export const PlotBandSvgLayer = memo(function PlotBandSvgLayer({
  bandPanel,
  axisBreak,
  colors,
  fonts,
  bandClipId,
  bandOuterClipId,
  gapArrowId,
}: PlotBandSvgLayerProps) {
  return (
    <g data-panel="band">
      <g clipPath={`url(#${bandClipId})`}>
        {/* High-symmetry vertical guides */}
        {bandPanel.kTicks.map((tick, idx) => {
          if (
            tick.x <= bandPanel.frame.x + 0.5 ||
            tick.x >= bandPanel.frame.x + bandPanel.frame.width - 0.5
          ) {
            return null;
          }
          return (
            <line
              key={`kguide-${idx}`}
              x1={tick.x}
              y1={bandPanel.frame.y}
              x2={tick.x}
              y2={bandPanel.frame.y + bandPanel.frame.height}
              stroke={colors.gridLine}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          );
        })}

        {/* E_F = 0 dashed reference */}
        {bandPanel.fermiY !== null && (
          <line
            x1={bandPanel.frame.x}
            y1={bandPanel.fermiY}
            x2={bandPanel.frame.x + bandPanel.frame.width}
            y2={bandPanel.fermiY}
            stroke={colors.fermiLine}
            strokeWidth={1.2}
            strokeDasharray="5 4"
          />
        )}

        {/* Fatband ribbons */}
        {bandPanel.fatbandRibbons.map((rib) => (
          <polygon
            key={rib.id}
            points={rib.points}
            fill={rib.fill}
            fillOpacity={rib.opacity}
            stroke="none"
          />
        ))}

        {/* Batched plain or base band curves */}
        {bandPanel.batchedCurves.map((batch) => (
          <path
            key={batch.id}
            d={batch.d}
            fill="none"
            stroke={batch.stroke}
            strokeWidth={batch.strokeWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={batch.dashed ? '5 3' : undefined}
            strokeOpacity={batch.opacity}
          />
        ))}

        {/* Batched quantized Colorline paths (~100x fewer SVG nodes) */}
        {bandPanel.batchedColorlinePaths.map((batch) => (
          <path
            key={batch.id}
            d={batch.d}
            fill="none"
            stroke={batch.stroke}
            strokeWidth={batch.strokeWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={batch.dashed ? '5 3' : undefined}
            strokeOpacity={batch.opacity}
          />
        ))}

        {/* Batched quantized unfolded band scatter dots (low -> high opacity Z-order) */}
        {bandPanel.batchedUnfoldDots?.map((batch) => (
          <path
            key={batch.id}
            d={batch.d}
            fill={batch.fill}
            fillOpacity={batch.fillOpacity}
            stroke="none"
          />
        ))}
      </g>

      {/* VBM / CBM markers and Band Gap arrow (clipped to outer frame so arrow crosses axis break) */}
      {bandPanel.gapAnnotation && (
        <g clipPath={`url(#${bandOuterClipId})`} data-panel="gap-annotation">
          <line
            x1={bandPanel.gapAnnotation.arrowX1}
            y1={bandPanel.gapAnnotation.arrowY1}
            x2={bandPanel.gapAnnotation.arrowX2}
            y2={bandPanel.gapAnnotation.arrowY2}
            stroke={colors.gapAccent}
            strokeWidth={1.4}
            strokeDasharray="4 3"
            markerEnd={`url(#${gapArrowId})`}
          />
          <circle
            cx={bandPanel.gapAnnotation.vbm.x}
            cy={bandPanel.gapAnnotation.vbm.y}
            r={4.5}
            fill={colors.vbmFill}
            stroke={colors.gapAccent}
            strokeWidth={2}
          />
          <circle
            cx={bandPanel.gapAnnotation.cbm.x}
            cy={bandPanel.gapAnnotation.cbm.y}
            r={4.5}
            fill={colors.cbmFill}
            stroke={colors.gapAccent}
            strokeWidth={1.6}
          />
          <text
            x={bandPanel.gapAnnotation.labelX}
            y={bandPanel.gapAnnotation.labelY}
            textAnchor={bandPanel.gapAnnotation.labelAnchor}
            fontSize={fonts.annotation}
            fontWeight={600}
            fill={colors.gapAccent}
            className="font-sans tabular-nums"
          >
            {bandPanel.gapAnnotation.labelText}
          </text>
        </g>
      )}

      {/* Full 4-side box frame */}
      <rect
        x={bandPanel.frame.x}
        y={bandPanel.frame.y}
        width={bandPanel.frame.width}
        height={bandPanel.frame.height}
        fill="none"
        stroke={colors.frameStroke}
        strokeWidth={1.4}
      />

      {/* Axis break boundary lines and double-slash (//) frame markers */}
      {axisBreak.enabled && bandPanel.breakMarks.length > 0 && (
        <g data-panel="band-axis-break" pointerEvents="none">
          <line
            x1={bandPanel.frame.x}
            y1={axisBreak.breakCoordStart}
            x2={bandPanel.frame.x + bandPanel.frame.width}
            y2={axisBreak.breakCoordStart}
            stroke={colors.gridLine}
            strokeWidth={0.9}
            strokeDasharray="3 3"
          />
          <line
            x1={bandPanel.frame.x}
            y1={axisBreak.breakCoordEnd}
            x2={bandPanel.frame.x + bandPanel.frame.width}
            y2={axisBreak.breakCoordEnd}
            stroke={colors.gridLine}
            strokeWidth={0.9}
            strokeDasharray="3 3"
          />
          {bandPanel.breakMarks.map((mark, idx) => (
            <g key={`bbm-${idx}`}>
              {colors.background !== null && (
                <line
                  x1={mark.x}
                  y1={mark.y - 3}
                  x2={mark.x}
                  y2={mark.y + 3}
                  stroke={colors.background}
                  strokeWidth={3}
                />
              )}
              <line
                x1={mark.x - 4.5}
                y1={mark.y - 2.6 + 2.8}
                x2={mark.x + 4.5}
                y2={mark.y - 2.6 - 2.8}
                stroke={colors.frameStroke}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
              <line
                x1={mark.x - 4.5}
                y1={mark.y + 2.6 + 2.8}
                x2={mark.x + 4.5}
                y2={mark.y + 2.6 - 2.8}
                stroke={colors.frameStroke}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            </g>
          ))}
        </g>
      )}

      {/* Inward Y ticks & numeric labels */}
      {bandPanel.yTicks.map((tick, idx) => {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        return (
          <g key={`by-${idx}`}>
            <line
              x1={bandPanel.frame.x}
              y1={tick.coord}
              x2={bandPanel.frame.x + len}
              y2={tick.coord}
              stroke={colors.tickStroke}
              strokeWidth={1.2}
            />
            <line
              x1={bandPanel.frame.x + bandPanel.frame.width}
              y1={tick.coord}
              x2={bandPanel.frame.x + bandPanel.frame.width - len}
              y2={tick.coord}
              stroke={colors.tickStroke}
              strokeWidth={1.2}
            />
            {tick.isMajor && tick.label && (
              <text
                x={bandPanel.frame.x - 10}
                y={tick.coord + fonts.tick * 0.35}
                textAnchor="end"
                fontSize={fonts.tick}
                fill={colors.textPrimary}
                className="font-sans tabular-nums"
              >
                {tick.label}
              </text>
            )}
          </g>
        );
      })}

      {/* Inward K-path ticks & high-symmetry labels */}
      {bandPanel.kTicks.map((tick, idx) => (
        <g key={`bk-${idx}`}>
          <line
            x1={tick.x}
            y1={bandPanel.frame.y + bandPanel.frame.height}
            x2={tick.x}
            y2={bandPanel.frame.y + bandPanel.frame.height - MAJOR_TICK_LEN}
            stroke={colors.tickStroke}
            strokeWidth={1.2}
          />
          <line
            x1={tick.x}
            y1={bandPanel.frame.y}
            x2={tick.x}
            y2={bandPanel.frame.y + MAJOR_TICK_LEN}
            stroke={colors.tickStroke}
            strokeWidth={1.2}
          />
          <text
            x={tick.x}
            y={bandPanel.frame.y + bandPanel.frame.height + fonts.tick + 8}
            textAnchor="middle"
            fontSize={fonts.tick}
            fontWeight={500}
            fill={colors.textPrimary}
            className="font-sans"
          >
            {tick.label}
          </text>
        </g>
      ))}

      {/* Rotated Y-axis energy title */}
      <text
        x={bandPanel.energyTitleX}
        y={bandPanel.energyTitleY}
        textAnchor="middle"
        fontSize={fonts.axisTitle}
        fontWeight={500}
        fill={colors.textPrimary}
        transform={`rotate(-90 ${bandPanel.energyTitleX} ${bandPanel.energyTitleY})`}
        className="font-sans"
      >
        <SvgAxisTitleContent
          title={bandPanel.energyAxisTitle}
          fontSize={fonts.axisTitle}
        />
      </text>
    </g>
  );
});
