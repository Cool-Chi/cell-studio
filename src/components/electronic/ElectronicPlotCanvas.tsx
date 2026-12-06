import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Crosshair,
  Download,
  FolderTree,
  Upload,
  X,
} from 'lucide-react';
import {
  computeElectronicPlotLayout,
  evaluatePlotCrosshair,
  type BandProjectionStyle,
  type PlotCrosshairHit,
  type PlotLayoutMode,
  type PlotLayoutResult,
  type PlotProjectionChannel,
  type SpinGapInfo,
} from '../../analysis/electronic';
import type { UseElectronicWorkspaceReturn } from '../../hooks';
import { useI18n } from '../../i18n';
import { collectElectronicGroups, type ProjectIndex, type ProjectTreeNode } from '../../project';
import { Button, SegmentedControl, type SegmentedControlOption } from '../ui';
import { PlotCrosshairHud } from './PlotCrosshairHud';

export interface ElectronicPlotCanvasProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly projectIndex: ProjectIndex | null;
  readonly theme: 'light' | 'dark';
  readonly onSelectProjectGroup: (node: ProjectTreeNode) => void;
  readonly onOpenExportModal?: () => void;
}

const MAJOR_TICK_LEN = 6;
const MINOR_TICK_LEN = 3.5;

function formatGapSummary(
  info: SpinGapInfo,
  labels: { readonly direct: string; readonly indirect: string; readonly metal: string },
): string {
  if (info.isMetal) return labels.metal;
  const kind = info.isDirect ? labels.direct : labels.indirect;
  return `${info.gapEv.toFixed(3)} eV · ${kind}`;
}

function clientToSvgCoords(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  viewBoxWidth: number,
  viewBoxHeight: number,
): { readonly x: number; readonly y: number } | null {
  const ctm = svg.getScreenCTM();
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

interface ElectronicSvgPlotProps {
  readonly layout: PlotLayoutResult;
  readonly crosshair: PlotCrosshairHit | null;
  readonly ariaLabel: string;
  readonly onPointerSvgMove: (svgX: number, svgY: number) => void;
  readonly onPointerSvgLeave: () => void;
}

function ElectronicSvgPlot({
  layout,
  crosshair,
  ariaLabel,
  onPointerSvgMove,
  onPointerSvgLeave,
}: ElectronicSvgPlotProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const activeTouchPointerRef = useRef<number | null>(null);

  const emitFromEvent = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg) return;
      const coords = clientToSvgCoords(
        svg,
        event.clientX,
        event.clientY,
        layout.viewBox.width,
        layout.viewBox.height,
      );
      if (coords) {
        onPointerSvgMove(coords.x, coords.y);
      }
    },
    [layout.viewBox.height, layout.viewBox.width, onPointerSvgMove],
  );

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      activeTouchPointerRef.current = event.pointerId;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure on synthetic events
      }
      emitFromEvent(event);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === 'mouse' || activeTouchPointerRef.current === event.pointerId) {
      emitFromEvent(event);
    }
  };

  const handlePointerUpOrCancel = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activeTouchPointerRef.current === event.pointerId) {
      activeTouchPointerRef.current = null;
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore capture release failure
      }
    }
  };

  const { viewBox, colors, fonts, bandPanel, dosPanel, legend } = layout;
  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${viewBox.width} ${viewBox.height}`}
      role="img"
      aria-label={ariaLabel}
      data-testid="electronic-plot-svg"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      onPointerLeave={() => {
        activeTouchPointerRef.current = null;
        onPointerSvgLeave();
      }}
      className="h-auto max-h-full w-full touch-none select-none"
    >
      <defs>
        {bandPanel && (
          <clipPath id={bandPanel.clipId}>
            <rect
              x={bandPanel.frame.x}
              y={bandPanel.frame.y}
              width={bandPanel.frame.width}
              height={bandPanel.frame.height}
            />
          </clipPath>
        )}
        {dosPanel && (
          <clipPath id={dosPanel.clipId}>
            <rect
              x={dosPanel.frame.x}
              y={dosPanel.frame.y}
              width={dosPanel.frame.width}
              height={dosPanel.frame.height}
            />
          </clipPath>
        )}
        <marker
          id="cs-live-gap-arrow"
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

      {/* Band Structure Panel */}
      {bandPanel && (
        <g data-panel="band">
          <g clipPath={`url(#${bandPanel.clipId})`}>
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

            {/* Plain or base curves */}
            {bandPanel.curves.map((curve) => (
              <path
                key={curve.id}
                d={curve.d}
                fill="none"
                stroke={curve.stroke}
                strokeWidth={curve.strokeWidth}
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeDasharray={curve.dashed ? '5 3' : undefined}
                strokeOpacity={curve.opacity}
              />
            ))}

            {/* Colorline segments */}
            {bandPanel.colorlineSegments.map((seg, idx) => (
              <line
                key={`cl-${seg.spin}-${seg.bandIndex}-${seg.kIndexStart}-${idx}`}
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke={seg.color}
                strokeWidth={seg.strokeWidth}
                strokeLinecap="round"
                strokeDasharray={seg.dashed ? '5 3' : undefined}
              />
            ))}

            {/* VBM / CBM markers and Band Gap arrow */}
            {bandPanel.gapAnnotation && (
              <g data-panel="gap-annotation">
                <line
                  x1={bandPanel.gapAnnotation.arrowX1}
                  y1={bandPanel.gapAnnotation.arrowY1}
                  x2={bandPanel.gapAnnotation.arrowX2}
                  y2={bandPanel.gapAnnotation.arrowY2}
                  stroke={colors.gapAccent}
                  strokeWidth={1.4}
                  strokeDasharray="4 3"
                  markerEnd="url(#cs-live-gap-arrow)"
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
          </g>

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
            {bandPanel.energyAxisTitle}
          </text>
        </g>
      )}

      {/* DOS Panel */}
      {dosPanel && (
        <g data-panel="dos">
          <g clipPath={`url(#${dosPanel.clipId})`}>
            {/* Mirror zero axis for ISPIN=2 */}
            {dosPanel.isSpinPolarizedMirrored && (
              <line
                x1={dosPanel.orientation === 'vertical' ? dosPanel.zeroDosCoord : dosPanel.frame.x}
                y1={dosPanel.orientation === 'vertical' ? dosPanel.frame.y : dosPanel.zeroDosCoord}
                x2={
                  dosPanel.orientation === 'vertical'
                    ? dosPanel.zeroDosCoord
                    : dosPanel.frame.x + dosPanel.frame.width
                }
                y2={
                  dosPanel.orientation === 'vertical'
                    ? dosPanel.frame.y + dosPanel.frame.height
                    : dosPanel.zeroDosCoord
                }
                stroke={colors.frameStroke}
                strokeWidth={1}
              />
            )}

            {/* E_F = 0 dashed reference */}
            {dosPanel.fermiLineCoord !== null && (
              <line
                x1={dosPanel.orientation === 'vertical' ? dosPanel.frame.x : dosPanel.fermiLineCoord}
                y1={dosPanel.orientation === 'vertical' ? dosPanel.fermiLineCoord : dosPanel.frame.y}
                x2={
                  dosPanel.orientation === 'vertical'
                    ? dosPanel.frame.x + dosPanel.frame.width
                    : dosPanel.fermiLineCoord
                }
                y2={
                  dosPanel.orientation === 'vertical'
                    ? dosPanel.fermiLineCoord
                    : dosPanel.frame.y + dosPanel.frame.height
                }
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

            {/* Crisp strokes */}
            {dosPanel.series.map((s) =>
              s.strokePath ? (
                <path
                  key={`${s.id}-stroke`}
                  d={s.strokePath}
                  fill="none"
                  stroke={s.stroke}
                  strokeWidth={s.strokeWidth}
                  strokeLinejoin="round"
                  strokeDasharray={s.dashed ? '5 3' : undefined}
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

          {dosPanel.orientation === 'vertical' ? (
            <>
              {/* Vertical energy ticks */}
              {dosPanel.energyTicks.map((tick, idx) => {
                const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
                return (
                  <g key={`de-${idx}`}>
                    <line
                      x1={dosPanel.frame.x}
                      y1={tick.coord}
                      x2={dosPanel.frame.x + len}
                      y2={tick.coord}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    <line
                      x1={dosPanel.frame.x + dosPanel.frame.width}
                      y1={tick.coord}
                      x2={dosPanel.frame.x + dosPanel.frame.width - len}
                      y2={tick.coord}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    {dosPanel.showEnergyTickLabels && tick.isMajor && tick.label && (
                      <text
                        x={dosPanel.frame.x - 10}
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

              {/* Horizontal DOS ticks */}
              {dosPanel.dosTicks.map((tick, idx) => {
                const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
                return (
                  <g key={`dd-${idx}`}>
                    <line
                      x1={tick.coord}
                      y1={dosPanel.frame.y + dosPanel.frame.height}
                      x2={tick.coord}
                      y2={dosPanel.frame.y + dosPanel.frame.height - len}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    <line
                      x1={tick.coord}
                      y1={dosPanel.frame.y}
                      x2={tick.coord}
                      y2={dosPanel.frame.y + len}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    {tick.isMajor && tick.label && (
                      <text
                        x={tick.coord}
                        y={dosPanel.frame.y + dosPanel.frame.height + fonts.tick + 8}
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

              <text
                x={dosPanel.dosTitleX}
                y={dosPanel.dosTitleY}
                textAnchor="middle"
                fontSize={fonts.axisTitle}
                fontWeight={500}
                fill={colors.textPrimary}
                className="font-sans"
              >
                {dosPanel.dosAxisTitle}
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
                  {dosPanel.energyAxisTitle}
                </text>
              )}
            </>
          ) : (
            <>
              {/* Horizontal energy ticks */}
              {dosPanel.energyTicks.map((tick, idx) => {
                const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
                return (
                  <g key={`he-${idx}`}>
                    <line
                      x1={tick.coord}
                      y1={dosPanel.frame.y + dosPanel.frame.height}
                      x2={tick.coord}
                      y2={dosPanel.frame.y + dosPanel.frame.height - len}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    <line
                      x1={tick.coord}
                      y1={dosPanel.frame.y}
                      x2={tick.coord}
                      y2={dosPanel.frame.y + len}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    {tick.isMajor && tick.label && (
                      <text
                        x={tick.coord}
                        y={dosPanel.frame.y + dosPanel.frame.height + fonts.tick + 8}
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

              {/* Vertical DOS ticks */}
              {dosPanel.dosTicks.map((tick, idx) => {
                const len = tick.isMajor ? MAJOR_TICK_LEN : MINOR_TICK_LEN;
                return (
                  <g key={`hd-${idx}`}>
                    <line
                      x1={dosPanel.frame.x}
                      y1={tick.coord}
                      x2={dosPanel.frame.x + len}
                      y2={tick.coord}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    <line
                      x1={dosPanel.frame.x + dosPanel.frame.width}
                      y1={tick.coord}
                      x2={dosPanel.frame.x + dosPanel.frame.width - len}
                      y2={tick.coord}
                      stroke={colors.tickStroke}
                      strokeWidth={1.2}
                    />
                    {tick.isMajor && tick.label && (
                      <text
                        x={dosPanel.frame.x - 10}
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
                  {dosPanel.energyAxisTitle}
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
                {dosPanel.dosAxisTitle}
              </text>
            </>
          )}
        </g>
      )}

      {/* Legend */}
      {legend.visible && legend.items.length > 0 && (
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
                  <line
                    x1={legend.x + 9}
                    y1={cy}
                    x2={legend.x + 25}
                    y2={cy}
                    stroke={item.color}
                    strokeWidth={2.2}
                    strokeDasharray={item.dashed ? '4 2.5' : undefined}
                  />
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
      )}

      {/* Interactive Crosshair Overlay */}
      {crosshair && (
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
      )}
    </svg>
  );
}

/**
 * Interactive Band Structure & Density of States plot canvas (M10 Phase 3).
 *
 * Renders the headless SVG layout 1:1 with live desktop hover and mobile touch
 * crosshair snapping, top-3 orbital readouts, empty-state dual-track drop zone
 * (zero `accept=`), and non-blocking PROCAR stream progress.
 */
export function ElectronicPlotCanvas({
  workspace,
  projectIndex,
  theme,
  onSelectProjectGroup,
  onOpenExportModal,
}: ElectronicPlotCanvasProps) {
  const { t } = useI18n();
  const [dragActive, setDragActive] = useState(false);
  const [crosshair, setCrosshair] = useState<PlotCrosshairHit | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const projectGroups = useMemo<readonly ProjectTreeNode[]>(() => {
    if (!projectIndex) return [];
    return collectElectronicGroups(projectIndex.rootNodes).slice(0, 6);
  }, [projectIndex]);

  const plotChannels = useMemo<readonly PlotProjectionChannel[]>(() => {
    return workspace.projectionChannels.map((ch) => ({
      id: ch.id,
      species: ch.species,
      orbital: ch.orbital,
      label: ch.label,
      color: ch.resolvedColor,
      enabled: ch.enabled,
    }));
  }, [workspace.projectionChannels]);

  const hasBand = workspace.bandData !== null;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;
  const isLoading = workspace.status === 'loading' || workspace.progress.active;

  const layout = useMemo<PlotLayoutResult | null>(() => {
    if (!hasData) return null;
    const { plotSettings } = workspace;
    return computeElectronicPlotLayout(
      {
        bandData: workspace.bandData,
        projectedBand: workspace.projectedBand,
        dosData: workspace.dosData,
        bandGap: workspace.bandGap,
        eFermi: workspace.resolvedFermi.eFermi,
      },
      {
        layoutMode: plotSettings.layoutMode,
        dosOrientation: plotSettings.dosOrientation,
        energyWindow: plotSettings.energyWindow ?? undefined,
        dosMax: plotSettings.dosMax,
        dosSmearing: plotSettings.dosSmearing,
        dosFillOpacity: plotSettings.dosFillOpacity,
        projectionStyle: plotSettings.projectionStyle,
        fatbandScale: plotSettings.fatbandScale,
        lineWidth: plotSettings.lineWidth,
        spinDisplay: plotSettings.spinDisplay,
        spinDownDashed: plotSettings.spinDownDashed,
        aspectRatioPreset: plotSettings.aspectRatioPreset,
        showGapMarkers: plotSettings.showGapMarkers,
        showLegend: plotSettings.showLegend,
        fontScale: plotSettings.fontScale,
        theme,
        channels: plotChannels,
        labels: {
          energyAxisTitle: t('electronic.energyAxisTitle'),
          dosAxisTitle: t('electronic.dosAxisTitle'),
          totalDosLabel: t('electronic.totalDosLabel'),
          spinUpLabel: t('electronic.gapSpinUp'),
          spinDownLabel: t('electronic.gapSpinDown'),
          directLabel: t('electronic.gapDirect'),
          indirectLabel: t('electronic.gapIndirect'),
        },
      },
    );
  }, [
    hasData,
    plotChannels,
    t,
    theme,
    workspace.bandData,
    workspace.bandGap,
    workspace.dosData,
    workspace.plotSettings,
    workspace.projectedBand,
    workspace.resolvedFermi.eFermi,
  ]);

  // Clear stale crosshair whenever underlying dataset or layout mode changes
  useEffect(() => {
    setCrosshair(null);
  }, [workspace.groupId, workspace.bandData, workspace.dosData, layout?.resolvedLayout]);

  const handlePointerSvgMove = useCallback(
    (svgX: number, svgY: number) => {
      if (!layout) return;
      const hit = evaluatePlotCrosshair(svgX, svgY, layout, {
        bandData: workspace.bandData,
        projectedBand: workspace.projectedBand,
        dosData: workspace.dosData,
        channels: plotChannels,
        spinDisplay: workspace.plotSettings.spinDisplay,
        dosSmearing: workspace.plotSettings.dosSmearing,
      });
      setCrosshair(hit);
    },
    [
      layout,
      plotChannels,
      workspace.bandData,
      workspace.dosData,
      workspace.plotSettings.dosSmearing,
      workspace.plotSettings.spinDisplay,
      workspace.projectedBand,
    ],
  );

  const handlePointerSvgLeave = useCallback(() => {
    setCrosshair(null);
  }, []);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
    event.target.value = '';
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget === event.target) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const files = event.dataTransfer.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
  };

  const layoutOptions: readonly SegmentedControlOption<PlotLayoutMode>[] = [
    { value: 'linked', label: t('electronic.layoutLinked') },
    { value: 'band', label: t('electronic.layoutBand') },
    { value: 'dos', label: t('electronic.layoutDos') },
  ];

  const projectionOptions: readonly SegmentedControlOption<BandProjectionStyle>[] = [
    { value: 'plain', label: t('electronic.projPlain') },
    { value: 'colorline', label: t('electronic.projColorline') },
    { value: 'fatband', label: t('electronic.projFatband') },
  ];

  const gapLabels = {
    direct: t('electronic.gapDirect'),
    indirect: t('electronic.gapIndirect'),
    metal: t('electronic.gapMetal'),
  };

  const isSpinPolarized =
    workspace.bandData?.spinMode === 2 || workspace.dosData?.spinMode === 2;

  return (
    <section
      aria-label={t('electronic.canvasAria')}
      data-testid="electronic-workspace-canvas"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative z-10 flex h-full w-full flex-col overflow-hidden bg-[var(--color-canvas)] pb-12 text-[var(--color-text)] md:pb-0 ${
        dragActive ? 'ring-2 ring-inset ring-[var(--color-accent)]' : ''
      }`}
    >
      {/* Intentionally zero accept= attribute across all file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label={t('electronic.fileInputAria')}
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* Non-blocking streaming parse progress strip */}
      {isLoading && (
        <div
          aria-live="polite"
          className="shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2.5 md:px-6"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums">
              {workspace.progress.percent !== null
                ? t('electronic.parsingProgress', {
                    name: workspace.progress.fileName ?? 'VASP',
                    percent: workspace.progress.percent,
                  })
                : t('electronic.parsingFile', {
                    name: workspace.progress.fileName ?? 'VASP',
                  })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={workspace.cancelElectronicLoad}
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('electronic.cancelParse')}</span>
            </Button>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-sm bg-[var(--color-border)]">
            <div
              className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
              style={{
                transform: `scaleX(${
                  workspace.progress.percent !== null
                    ? Math.max(0.06, workspace.progress.percent / 100)
                    : 0.3
                })`,
              }}
            />
          </div>
        </div>
      )}

      {/* Error Notice */}
      {workspace.errorMessage && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2.5 border-b border-[var(--color-danger)]/30 bg-[var(--color-danger-subtle)] px-4 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-danger)] md:px-6"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{workspace.errorMessage}</span>
        </div>
      )}

      {/* Empty State: Dual-Track Drop Zone + Project Group Shortcuts */}
      {!hasData && !isLoading && (
        <div className="flex min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          <div className="mx-auto my-auto flex w-full max-w-xl flex-col gap-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[var(--color-accent)]">
                <Activity className="h-5 w-5 shrink-0" aria-hidden="true" />
                <h1 className="text-[length:var(--text-lg)] font-semibold leading-[1.3] text-[var(--color-text)]">
                  {t('electronic.emptyTitle')}
                </h1>
              </div>
              <p className="text-[length:var(--text-body)] leading-[1.55] text-[var(--color-text-muted)]">
                {t('electronic.emptyDesc')}
              </p>
            </div>

            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] p-5">
              <Button
                variant="primary"
                size="md"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('electronic.selectFiles')}</span>
              </Button>
              <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                {t('electronic.dropHint')}
              </p>
            </div>

            {projectGroups.length > 0 && (
              <div className="space-y-2.5 border-t border-[var(--color-border)] pt-4">
                <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                  {t('electronic.projectGroupsTitle')}
                </p>
                <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                  {projectGroups.map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => onSelectProjectGroup(node)}
                      aria-label={t('electronic.loadGroupAria', { name: node.name })}
                      className="flex min-h-10 w-full items-center justify-between gap-3 px-2 py-2 text-left text-[length:var(--text-body)] leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <FolderTree
                          className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium">{node.name}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                        {node.relativePath || '.'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Loaded Interactive Plot Workspace */}
      {hasData && layout && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Compact Top Instrument Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 md:px-5">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h1 className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]">
                {workspace.groupName ?? t('electronic.panelTitle')}
              </h1>
              {workspace.bandGap && (
                <span className="shrink-0 font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                  {formatGapSummary(workspace.bandGap.overall, gapLabels)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasBand && hasDos && (
                <SegmentedControl
                  options={layoutOptions}
                  value={layout.resolvedLayout}
                  onChange={(next) => workspace.updatePlotSettings({ layoutMode: next })}
                  ariaLabel={t('electronic.plotLayoutAria')}
                  size="sm"
                />
              )}

              {hasBand && workspace.projectedBand && (
                <SegmentedControl
                  options={projectionOptions}
                  value={workspace.plotSettings.projectionStyle}
                  onChange={(next) => workspace.updatePlotSettings({ projectionStyle: next })}
                  ariaLabel={t('electronic.projectionStyleAria')}
                  size="sm"
                />
              )}

              {workspace.bandGap && !workspace.bandGap.overall.isMetal && (
                <Button
                  variant={workspace.plotSettings.showGapMarkers ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={workspace.plotSettings.showGapMarkers}
                  onClick={() =>
                    workspace.updatePlotSettings({
                      showGapMarkers: !workspace.plotSettings.showGapMarkers,
                    })
                  }
                >
                  <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.gapMarkersToggle')}</span>
                </Button>
              )}

              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('electronic.addFiles')}</span>
              </Button>

              {onOpenExportModal && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onOpenExportModal}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('electronic.exportShort')}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Uncached Large Files Gentle Notice */}
          {workspace.uncachedFiles.length > 0 && (
            <div className="flex shrink-0 items-start gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-warning)] md:px-5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                {t('electronic.uncachedNotice', {
                  names: workspace.uncachedFiles.map((f) => f.name).join(', '),
                })}
              </p>
            </div>
          )}

          {/* Central Publication SVG Stage */}
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-2 py-2.5 md:px-6 md:py-4">
            <div className="flex h-full max-h-[680px] w-full max-w-[1080px] items-center justify-center">
              <ElectronicSvgPlot
                layout={layout}
                crosshair={crosshair}
                ariaLabel={t('electronic.plotSvgAria')}
                onPointerSvgMove={handlePointerSvgMove}
                onPointerSvgLeave={handlePointerSvgLeave}
              />
            </div>
          </div>

          {/* Docked Non-Occluding Crosshair Readout HUD */}
          <PlotCrosshairHud hit={crosshair} isSpinPolarized={isSpinPolarized} />
        </div>
      )}
    </section>
  );
}
