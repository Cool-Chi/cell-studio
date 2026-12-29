import { memo } from 'react';
import type { PlotLayoutResult } from '../../../analysis/electronic';
import { SvgAxisTitleContent } from './SvgAxisTitleContent';

const MAJOR_TICK_LEN = 6;
const MINOR_TICK_LEN = 3.5;

type DosPanelLayout = NonNullable<PlotLayoutResult['dosPanel']>;
type DosTick = DosPanelLayout['energyTicks'][number];

export interface PlotDosSvgLayerProps {
  readonly dosPanel: DosPanelLayout;
  readonly axisBreak: PlotLayoutResult['axisBreak'];
  readonly colors: PlotLayoutResult['colors'];
  readonly fonts: PlotLayoutResult['fonts'];
  readonly dosClipId: string;
}

interface AxisTickListProps {
  readonly ticks: readonly DosTick[];
  readonly keyPrefix: string;
  readonly axis: 'vertical' | 'horizontal';
  readonly frame: DosPanelLayout['frame'];
  readonly showLabels: boolean;
  readonly colors: PlotLayoutResult['colors'];
  readonly fonts: PlotLayoutResult['fonts'];
}

function AxisTickList({
  ticks,
  keyPrefix,
  axis,
  frame,
  showLabels,
  colors,
  fonts,
}: AxisTickListProps) {
  return (
    <>
      {ticks.map((tick, idx) => {
        const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
        if (axis === 'vertical') {
          return (
            <g key={`${keyPrefix}-${idx}`}>
              <line
                x1={frame.x}
                y1={tick.coord}
                x2={frame.x + len}
                y2={tick.coord}
                stroke={colors.tickStroke}
                strokeWidth={1.2}
              />
              <line
                x1={frame.x + frame.width}
                y1={tick.coord}
                x2={frame.x + frame.width - len}
                y2={tick.coord}
                stroke={colors.tickStroke}
                strokeWidth={1.2}
              />
              {showLabels && tick.isMajor && tick.label && (
                <text
                  x={frame.x - 10}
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
        }

        return (
          <g key={`${keyPrefix}-${idx}`}>
            <line
              x1={tick.coord}
              y1={frame.y + frame.height}
              x2={tick.coord}
              y2={frame.y + frame.height - len}
              stroke={colors.tickStroke}
              strokeWidth={1.2}
            />
            <line
              x1={tick.coord}
              y1={frame.y}
              x2={tick.coord}
              y2={frame.y + len}
              stroke={colors.tickStroke}
              strokeWidth={1.2}
            />
            {showLabels && tick.isMajor && tick.label && (
              <text
                x={tick.coord}
                y={frame.y + frame.height + fonts.tick + 8}
                textAnchor="middle"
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
    </>
  );
}

/**
 * Memoized Density of States SVG panel: ISPIN=2 mirror axis, Fermi reference,
 * Total/PDOS area fills and orbital-styled strokes, 4-side box frame,
 * axis break markers, and vertical/horizontal ticks & titles.
 */
export const PlotDosSvgLayer = memo(function PlotDosSvgLayer({
  dosPanel,
  axisBreak,
  colors,
  fonts,
  dosClipId,
}: PlotDosSvgLayerProps) {
  const isVertical = dosPanel.orientation === 'vertical';

  return (
    <g data-panel="dos">
      <g clipPath={`url(#${dosClipId})`}>
        {/* Mirror zero axis for ISPIN=2 */}
        {dosPanel.isSpinPolarizedMirrored && (
          <line
            x1={isVertical ? dosPanel.zeroDosCoord : dosPanel.frame.x}
            y1={isVertical ? dosPanel.frame.y : dosPanel.zeroDosCoord}
            x2={isVertical ? dosPanel.zeroDosCoord : dosPanel.frame.x + dosPanel.frame.width}
            y2={isVertical ? dosPanel.frame.y + dosPanel.frame.height : dosPanel.zeroDosCoord}
            stroke={colors.frameStroke}
            strokeWidth={1}
          />
        )}

        {/* E_F = 0 dashed reference */}
        {dosPanel.fermiLineCoord !== null && (
          <line
            x1={isVertical ? dosPanel.frame.x : dosPanel.fermiLineCoord}
            y1={isVertical ? dosPanel.fermiLineCoord : dosPanel.frame.y}
            x2={isVertical ? dosPanel.frame.x + dosPanel.frame.width : dosPanel.fermiLineCoord}
            y2={isVertical ? dosPanel.fermiLineCoord : dosPanel.frame.y + dosPanel.frame.height}
            stroke={colors.fermiLine}
            strokeWidth={1.2}
            strokeDasharray="5 4"
          />
        )}

        {/* Area fills */}
        {dosPanel.series.map((s) =>
          s.fillPath && s.fillOpacity > 0 ? (
            <path
              key={`${s.id}-fill`}
              d={s.fillPath}
              fill={s.fill}
              fillOpacity={s.fillOpacity}
              stroke="none"
            />
          ) : null,
        )}

        {/* Crisp strokes with orbital-distinct line styles */}
        {dosPanel.series.map((s) =>
          s.strokePath ? (
            <path
              key={`${s.id}-stroke`}
              d={s.strokePath}
              fill="none"
              stroke={s.stroke}
              strokeWidth={s.strokeWidth}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.strokeDasharray ?? (s.dashed ? '5 3' : undefined)}
            />
          ) : null,
        )}
      </g>

      {/* Full 4-side box frame */}
      <rect
        x={dosPanel.frame.x}
        y={dosPanel.frame.y}
        width={dosPanel.frame.width}
        height={dosPanel.frame.height}
        fill="none"
        stroke={colors.frameStroke}
        strokeWidth={1.4}
      />

      {/* Axis break boundary lines and double-slash (//) frame markers */}
      {axisBreak.enabled && dosPanel.breakMarks.length > 0 && (
        <g data-panel="dos-axis-break" pointerEvents="none">
          {isVertical ? (
            <>
              <line
                x1={dosPanel.frame.x}
                y1={axisBreak.breakCoordStart}
                x2={dosPanel.frame.x + dosPanel.frame.width}
                y2={axisBreak.breakCoordStart}
                stroke={colors.gridLine}
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
              <line
                x1={dosPanel.frame.x}
                y1={axisBreak.breakCoordEnd}
                x2={dosPanel.frame.x + dosPanel.frame.width}
                y2={axisBreak.breakCoordEnd}
                stroke={colors.gridLine}
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
            </>
          ) : (
            <>
              <line
                x1={axisBreak.breakCoordStart}
                y1={dosPanel.frame.y}
                x2={axisBreak.breakCoordStart}
                y2={dosPanel.frame.y + dosPanel.frame.height}
                stroke={colors.gridLine}
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
              <line
                x1={axisBreak.breakCoordEnd}
                y1={dosPanel.frame.y}
                x2={axisBreak.breakCoordEnd}
                y2={dosPanel.frame.y + dosPanel.frame.height}
                stroke={colors.gridLine}
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
            </>
          )}
          {dosPanel.breakMarks.map((mark, idx) => {
            const isVerticalMark = mark.orientation === 'vertical-axis';
            const maskLine = isVerticalMark
              ? { x1: mark.x, y1: mark.y - 3, x2: mark.x, y2: mark.y + 3 }
              : { x1: mark.x - 3, y1: mark.y, x2: mark.x + 3, y2: mark.y };
            const slash1 = isVerticalMark
              ? { x1: mark.x - 4.5, y1: mark.y - 2.6 + 2.8, x2: mark.x + 4.5, y2: mark.y - 2.6 - 2.8 }
              : { x1: mark.x - 2.6 - 2.8, y1: mark.y + 4.5, x2: mark.x - 2.6 + 2.8, y2: mark.y - 4.5 };
            const slash2 = isVerticalMark
              ? { x1: mark.x - 4.5, y1: mark.y + 2.6 + 2.8, x2: mark.x + 4.5, y2: mark.y + 2.6 - 2.8 }
              : { x1: mark.x + 2.6 - 2.8, y1: mark.y + 4.5, x2: mark.x + 2.6 + 2.8, y2: mark.y - 4.5 };
            return (
              <g key={`dbm-${idx}`}>
                {colors.background !== null && (
                  <line {...maskLine} stroke={colors.background} strokeWidth={3} />
                )}
                <line
                  {...slash1}
                  stroke={colors.frameStroke}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                />
                <line
                  {...slash2}
                  stroke={colors.frameStroke}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                />
              </g>
            );
          })}
        </g>
      )}

      {isVertical ? (
        <>
          <AxisTickList
            ticks={dosPanel.energyTicks}
            keyPrefix="de"
            axis="vertical"
            frame={dosPanel.frame}
            showLabels={dosPanel.showEnergyTickLabels}
            colors={colors}
            fonts={fonts}
          />
          <AxisTickList
            ticks={dosPanel.dosTicks}
            keyPrefix="dd"
            axis="horizontal"
            frame={dosPanel.frame}
            showLabels={true}
            colors={colors}
            fonts={fonts}
          />
          <text
            x={dosPanel.dosTitleX}
            y={dosPanel.dosTitleY}
            textAnchor="middle"
            fontSize={fonts.axisTitle}
            fontWeight={500}
            fill={colors.textPrimary}
            className="font-sans"
          >
            <SvgAxisTitleContent
              title={dosPanel.dosAxisTitle}
              fontSize={fonts.axisTitle}
            />
          </text>
          {dosPanel.energyAxisTitle && (
            <text
              x={dosPanel.energyTitleX}
              y={dosPanel.energyTitleY}
              textAnchor="middle"
              fontSize={fonts.axisTitle}
              fontWeight={500}
              fill={colors.textPrimary}
              transform={`rotate(-90 ${dosPanel.energyTitleX} ${dosPanel.energyTitleY})`}
              className="font-sans"
            >
              <SvgAxisTitleContent
                title={dosPanel.energyAxisTitle}
                fontSize={fonts.axisTitle}
              />
            </text>
          )}
        </>
      ) : (
        <>
          <AxisTickList
            ticks={dosPanel.energyTicks}
            keyPrefix="he"
            axis="horizontal"
            frame={dosPanel.frame}
            showLabels={true}
            colors={colors}
            fonts={fonts}
          />
          <AxisTickList
            ticks={dosPanel.dosTicks}
            keyPrefix="hd"
            axis="vertical"
            frame={dosPanel.frame}
            showLabels={true}
            colors={colors}
            fonts={fonts}
          />
          {dosPanel.energyAxisTitle && (
            <text
              x={dosPanel.energyTitleX}
              y={dosPanel.energyTitleY}
              textAnchor="middle"
              fontSize={fonts.axisTitle}
              fontWeight={500}
              fill={colors.textPrimary}
              className="font-sans"
            >
              <SvgAxisTitleContent
                title={dosPanel.energyAxisTitle}
                fontSize={fonts.axisTitle}
              />
            </text>
          )}
          <text
            x={dosPanel.dosTitleX}
            y={dosPanel.dosTitleY}
            textAnchor="middle"
            fontSize={fonts.axisTitle}
            fontWeight={500}
            fill={colors.textPrimary}
            transform={`rotate(-90 ${dosPanel.dosTitleX} ${dosPanel.dosTitleY})`}
            className="font-sans"
          >
            <SvgAxisTitleContent
              title={dosPanel.dosAxisTitle}
              fontSize={fonts.axisTitle}
            />
          </text>
        </>
      )}
    </g>
  );
});
