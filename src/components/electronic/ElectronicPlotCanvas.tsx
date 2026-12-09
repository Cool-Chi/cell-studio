import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  Crosshair,
  FolderTree,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  computeElectronicPlotLayout,
  computeMagnifierScreenPosition,
  computeMagnifierViewBox,
  computeMobilePlotStageMetrics,
  evaluatePlotCrosshair,
  prepareElectronicPlotDataCache,
  type BandProjectionStyle,
  type PlotCrosshairHit,
  type PlotLayoutMode,
  type PlotLayoutResult,
  type PlotProjectionChannel,
  type SpinGapInfo,
} from '../../analysis/electronic';
import type {
  ElectronicPlotPipeline,
  HeaderTier,
  UseElectronicWorkspaceReturn,
} from '../../hooks';
import { useI18n } from '../../i18n';
import {
  buildElectronicGroups,
  findProjectNodeById,
  type ElectronicGroup,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../project';
import { formatLeafGroupName } from '../AppHeader';
import type { MobileSheetSnap } from '../InspectorPanel';
import { Button, SegmentedControl, Switch, type SegmentedControlOption } from '../ui';
import { PlotCrosshairHud } from './PlotCrosshairHud';

export interface ElectronicPlotCanvasProps {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly projectIndex: ProjectIndex | null;
  readonly electronicGroups?: readonly ElectronicGroup[];
  readonly theme: 'light' | 'dark';
  readonly onSelectProjectGroup?: (node: ProjectTreeNode) => void;
  readonly onSelectElectronicGroup?: (group: ElectronicGroup) => void;
  readonly onReconnectHandle?: () => void | Promise<void>;
  readonly onOpenExportModal?: () => void;
  readonly onResetWindowDrag?: () => void;
  readonly mobileSheetSnap?: MobileSheetSnap;
  readonly plotPipeline?: ElectronicPlotPipeline;
  readonly headerTier?: HeaderTier;
  readonly isPortraitMobileSheet?: boolean;
  readonly getInitialBottomInset?: () => number;
  readonly registerBottomInsetListener?: (
    listener: ((insetPx: number, phase?: 'frame' | 'commit') => void) | null,
  ) => void;
  readonly zenMode?: boolean;
}

const MAJOR_TICK_LEN = 6;
const MINOR_TICK_LEN = 3.5;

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

interface ElectronicPlotSceneProps {
  readonly layout: PlotLayoutResult;
  /** Unique prefix (`"live"` or `"loupe"`) so `<clipPath>` and `<marker>` IDs never collide. */
  readonly clipPrefix: string;
}

/**
 * Memoized pure SVG scene interior shared between the primary plot and the circular 2.8x
 * vector magnifier loupe. Uses batched compound `<path>` elements for ~100x SVG DOM reduction
 * and intentionally omits crosshair props so hovering never reconciles curves.
 */
const ElectronicPlotScene = memo(function ElectronicPlotScene({
  layout,
  clipPrefix,
}: ElectronicPlotSceneProps) {
  const { viewBox, colors, fonts, bandPanel, dosPanel, legend } = layout;
  const legendRowH = Math.max(20, Math.round(fonts.legend * 1.48));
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

      {/* Band Structure Panel */}
      {bandPanel && (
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
          {layout.axisBreak.enabled && bandPanel.breakMarks.length > 0 && (
            <g data-panel="band-axis-break" pointerEvents="none">
              <line
                x1={bandPanel.frame.x}
                y1={layout.axisBreak.breakCoordStart}
                x2={bandPanel.frame.x + bandPanel.frame.width}
                y2={layout.axisBreak.breakCoordStart}
                stroke={colors.gridLine}
                strokeWidth={0.9}
                strokeDasharray="3 3"
              />
              <line
                x1={bandPanel.frame.x}
                y1={layout.axisBreak.breakCoordEnd}
                x2={bandPanel.frame.x + bandPanel.frame.width}
                y2={layout.axisBreak.breakCoordEnd}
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
            {bandPanel.energyAxisTitle}
          </text>
        </g>
      )}

      {/* DOS Panel */}
      {dosPanel && (
        <g data-panel="dos">
          <g clipPath={`url(#${dosClipId})`}>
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
          {layout.axisBreak.enabled && dosPanel.breakMarks.length > 0 && (
            <g data-panel="dos-axis-break" pointerEvents="none">
              {dosPanel.orientation === 'vertical' ? (
                <>
                  <line
                    x1={dosPanel.frame.x}
                    y1={layout.axisBreak.breakCoordStart}
                    x2={dosPanel.frame.x + dosPanel.frame.width}
                    y2={layout.axisBreak.breakCoordStart}
                    stroke={colors.gridLine}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={dosPanel.frame.x}
                    y1={layout.axisBreak.breakCoordEnd}
                    x2={dosPanel.frame.x + dosPanel.frame.width}
                    y2={layout.axisBreak.breakCoordEnd}
                    stroke={colors.gridLine}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                </>
              ) : (
                <>
                  <line
                    x1={layout.axisBreak.breakCoordStart}
                    y1={dosPanel.frame.y}
                    x2={layout.axisBreak.breakCoordStart}
                    y2={dosPanel.frame.y + dosPanel.frame.height}
                    stroke={colors.gridLine}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={layout.axisBreak.breakCoordEnd}
                    y1={dosPanel.frame.y}
                    x2={layout.axisBreak.breakCoordEnd}
                    y2={dosPanel.frame.y + dosPanel.frame.height}
                    stroke={colors.gridLine}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                </>
              )}
              {dosPanel.breakMarks.map((mark, idx) => (
                <g key={`dbm-${idx}`}>
                  {mark.orientation === 'vertical-axis' ? (
                    <>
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
                    </>
                  ) : (
                    <>
                      {colors.background !== null && (
                        <line
                          x1={mark.x - 3}
                          y1={mark.y}
                          x2={mark.x + 3}
                          y2={mark.y}
                          stroke={colors.background}
                          strokeWidth={3}
                        />
                      )}
                      <line
                        x1={mark.x - 2.6 - 2.8}
                        y1={mark.y + 4.5}
                        x2={mark.x - 2.6 + 2.8}
                        y2={mark.y - 4.5}
                        stroke={colors.frameStroke}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                      />
                      <line
                        x1={mark.x + 2.6 - 2.8}
                        y1={mark.y + 4.5}
                        x2={mark.x + 2.6 + 2.8}
                        y2={mark.y - 4.5}
                        stroke={colors.frameStroke}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                      />
                    </>
                  )}
                </g>
              ))}
            </g>
          )}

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
      )}
    </>
  );
});

interface ElectronicSvgPlotProps {
  readonly layout: PlotLayoutResult;
  readonly crosshair: PlotCrosshairHit | null;
  readonly ariaLabel: string;
  readonly loupeAriaLabel: string;
  readonly plotSvgRef?: React.MutableRefObject<SVGSVGElement | null>;
  readonly initialPlotTransformCss?: string;
  readonly isMobileReframed?: boolean;
  readonly onPointerSvgMove: (svgX: number, svgY: number) => void;
  readonly onPointerSvgLeave: () => void;
  readonly onLoupeActiveChange: (active: boolean) => void;
}

const ElectronicSvgPlot = memo(function ElectronicSvgPlot({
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
}: ElectronicSvgPlotProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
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

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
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

  const { viewBox, colors, bandPanel, dosPanel } = layout;

  const loupeMetrics = useMemo(() => {
    if (!loupe) return null;
    const config = resolveLoupePointerConfig(loupe.pointerKind);
    const magVb = computeMagnifierViewBox(
      loupe.svgX,
      loupe.svgY,
      viewBox,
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
  }, [loupe, viewBox]);

  const aspectRatio = viewBox.width / Math.max(1, viewBox.height);

  return (
    <div
      ref={stageRef}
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
        onPointerLeave={(event) => {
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
        }}
        style={{
          width: `min(100cqw, calc(100cqh * ${aspectRatio}))`,
          height: `min(100cqh, calc(100cqw / ${aspectRatio}))`,
          transform: initialPlotTransformCss,
          transformOrigin: 'center center',
        }}
        className="block max-h-full max-w-full touch-none select-none [-webkit-touch-callout:none]"
      >
        {/* Memoized Pure Plot Scene (never re-renders on crosshair hover) */}
        <ElectronicPlotScene layout={layout} clipPrefix="live" />

        {/* Interactive Crosshair Overlay (hidden while magnifier loupe is active) */}
        {crosshair && !loupe && (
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
      </div>

      {/* Circular 2.5x Lossless Vector Magnifier Loupe (Desktop Shift-hold / Mobile Long-press, viewport-fixed z-40) */}
      {loupeMetrics && (
        <div
          role="img"
          aria-label={loupeAriaLabel}
          data-testid="electronic-plot-loupe"
          className="pointer-events-none fixed top-0 left-0 z-40 overflow-hidden rounded-full border-[1.5px] border-[var(--color-border-strong)] bg-[var(--color-canvas)] shadow-2xl ring-1 ring-[var(--color-accent)]/35"
          style={{
            width: loupeMetrics.diameter,
            height: loupeMetrics.diameter,
            transform: `translate3d(${loupeMetrics.screenPos.left}px, ${loupeMetrics.screenPos.top}px, 0)`,
          }}
        >
          <svg
            viewBox={loupeMetrics.magVb.viewBoxAttr}
            width={loupeMetrics.diameter}
            height={loupeMetrics.diameter}
            aria-hidden="true"
            className="block h-full w-full"
          >
            <ElectronicPlotScene layout={layout} clipPrefix="loupe" />
          </svg>

          {/* Subtle Center Precision Crosshair */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--color-accent)]/35" />
            <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--color-accent)]/35" />
            <div className="h-1.5 w-1.5 rounded-full border border-[var(--color-accent)]/80 bg-[var(--color-surface)]/80" />
          </div>
        </div>
      )}
    </div>
  );
});

/**
 * Interactive Band Structure & Density of States plot canvas (M10).
 *
 * Renders the headless SVG layout 1:1 with 2-stage memoized data caching, batched
 * SVG paths, live crosshair snapping, circular 2.8x vector magnifier loupe
 * (desktop Shift-hold / mobile long-press), empty-state dual-track drop zone
 * (unfiltered file input), and non-blocking PROCAR stream progress.
 */
export const ElectronicPlotCanvas = memo(function ElectronicPlotCanvas({
  workspace,
  projectIndex,
  electronicGroups,
  theme,
  onSelectProjectGroup,
  onSelectElectronicGroup,
  onReconnectHandle,
  onResetWindowDrag,
  mobileSheetSnap = 'collapsed',
  plotPipeline,
  headerTier = 'wide',
  isPortraitMobileSheet = false,
  getInitialBottomInset,
  registerBottomInsetListener,
  zenMode = false,
}: ElectronicPlotCanvasProps) {
  const { t } = useI18n();
  const isMobileSheetFlip = plotPipeline
    ? plotPipeline === 'mobile-sheet-flip'
    : isPortraitMobileSheet;
  const resolvedPlotPipeline: ElectronicPlotPipeline = isMobileSheetFlip
    ? 'mobile-sheet-flip'
    : 'desktop-resize';
  const [dragActive, setDragActive] = useState(false);
  const [crosshair, setCrosshair] = useState<PlotCrosshairHit | null>(null);
  const [loupeActive, setLoupeActive] = useState(false);
  const [groupSearch, setGroupSearch] = useState('');
  const [showAuxiliaryGroups, setShowAuxiliaryGroups] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef<number>(0);

  // Refs for frame-locked mobile bottom-sheet synchronization (zero document reflow)
  const plotStageHostRef = useRef<HTMLDivElement | null>(null);
  const plotInnerStageRef = useRef<HTMLDivElement | null>(null);
  const plotSvgRef = useRef<SVGSVGElement | null>(null);
  const hudFloatingWrapperRef = useRef<HTMLDivElement | null>(null);
  const liveBottomInsetPxRef = useRef<number>(getInitialBottomInset?.() ?? 0);
  const resizeRafRef = useRef<number | null>(null);
  const lastCommittedContainerSizeRef = useRef<{ width: number; height: number } | null>(null);
  const prevMobileSheetFlipRef = useRef<boolean>(isMobileSheetFlip);
  const prevAspectRatioPresetRef = useRef(workspace.plotSettings.aspectRatioPreset);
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

  const resetLocalDragState = useCallback(() => {
    dragCounterRef.current = 0;
    setDragActive(false);
  }, []);

  const resolvedElectronicGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (electronicGroups) return electronicGroups;
    if (!projectIndex) return [];
    return buildElectronicGroups(projectIndex);
  }, [electronicGroups, projectIndex]);

  const primaryElectronicGroups = useMemo(
    () => resolvedElectronicGroups.filter((group) => group.tier === 'primary'),
    [resolvedElectronicGroups],
  );
  const auxiliaryElectronicGroups = useMemo(
    () => resolvedElectronicGroups.filter((group) => group.tier === 'auxiliary'),
    [resolvedElectronicGroups],
  );

  const visibleElectronicGroups = useMemo(() => {
    const pool = showAuxiliaryGroups ? resolvedElectronicGroups : primaryElectronicGroups;
    const trimmed = groupSearch.trim().toLowerCase();
    if (!trimmed) return pool;
    return pool.filter((group) => {
      return (
        group.displayName.toLowerCase().includes(trimmed) ||
        group.sourceSummary.toLowerCase().includes(trimmed) ||
        (group.variantSuffix !== null && group.variantSuffix.toLowerCase().includes(trimmed))
      );
    });
  }, [resolvedElectronicGroups, primaryElectronicGroups, showAuxiliaryGroups, groupSearch]);

  const handleEmptyGroupSelect = useCallback(
    (group: ElectronicGroup) => {
      if (onSelectElectronicGroup) {
        onSelectElectronicGroup(group);
        return;
      }
      if (onSelectProjectGroup && projectIndex) {
        const targetId =
          group.containerNodeId ??
          group.bandNodeId ??
          group.dosNodeId ??
          group.scfNodeId ??
          group.relaxNodeId;
        const targetNode = targetId
          ? findProjectNodeById(projectIndex.rootNodes, targetId)
          : null;
        if (targetNode) {
          onSelectProjectGroup(targetNode);
          return;
        }
      }
      void workspace.loadElectronicFromGroup(group);
    },
    [onSelectElectronicGroup, onSelectProjectGroup, projectIndex, workspace],
  );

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

  // Stage A key ignores color hexes so dragging `<input type="color">` never re-runs Gaussian smearing
  const channelTopologyKey = useMemo(
    () =>
      workspace.projectionChannels
        .filter((ch) => ch.enabled)
        .map((ch) => `${ch.species}:${ch.orbital}`)
        .join('|'),
    [workspace.projectionChannels],
  );

  const topologyChannels = useMemo(
    () =>
      channelTopologyKey
        ? channelTopologyKey.split('|').map((entry) => {
            const sep = entry.indexOf(':');
            return {
              species: sep > 0 ? entry.slice(0, sep) : entry,
              orbital: sep > 0 ? entry.slice(sep + 1) : 'tot',
              enabled: true,
            };
          })
        : [],
    [channelTopologyKey],
  );

  const hasBand = workspace.bandData !== null;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;
  const isLoading = workspace.status === 'loading' || workspace.progress.active;

  // Stage A (Heavy Data Cache): dataset energy bounds + Gaussian-smeared Total & PDOS arrays
  const dataCache = useMemo(
    () =>
      hasData
        ? prepareElectronicPlotDataCache({
            bandData: workspace.bandData,
            dosData: workspace.dosData,
            eFermi: workspace.resolvedFermi.eFermi,
            dosSmearing: workspace.plotSettings.dosSmearing,
            channels: topologyChannels,
          })
        : null,
    [
      hasData,
      workspace.bandData,
      workspace.dosData,
      workspace.resolvedFermi.eFermi,
      workspace.plotSettings.dosSmearing,
      topologyChannels,
    ],
  );

  const effectiveContainerSize =
    workspace.plotSettings.aspectRatioPreset === 'auto'
      ? workspace.previewContainerSize
      : null;

  // Stage B (Lightweight Style & Geometry Layout): reuses Stage A smeared arrays on color drags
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
        containerSize: effectiveContainerSize,
        showGapMarkers: plotSettings.showGapMarkers,
        activeGapPairIndex: plotSettings.activeGapPairIndex,
        skipBandGap: plotSettings.skipBandGap,
        showLegend: plotSettings.showLegend,
        fontScale: plotSettings.fontScale,
        theme,
        channels: plotChannels,
        dataCache,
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
    dataCache,
    effectiveContainerSize,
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

  // Clear local drag ring whenever workspace finishes loading or files change
  useEffect(() => {
    resetLocalDragState();
  }, [workspace.status, workspace.loadedFiles, resetLocalDragState]);

  // Global capture-phase safety listeners so dragActive never gets stuck
  useEffect(() => {
    const handleGlobalReset = () => {
      if (dragCounterRef.current !== 0) {
        dragCounterRef.current = 0;
      }
      setDragActive(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleGlobalReset();
    };
    window.addEventListener('drop', handleGlobalReset, true);
    window.addEventListener('dragend', handleGlobalReset, true);
    window.addEventListener('blur', handleGlobalReset);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('drop', handleGlobalReset, true);
      window.removeEventListener('dragend', handleGlobalReset, true);
      window.removeEventListener('blur', handleGlobalReset);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  const latestViewBoxRef = useRef<{ readonly width: number; readonly height: number }>(
    layout?.viewBox ?? { width: 960, height: 540 },
  );
  latestViewBoxRef.current = layout?.viewBox ?? { width: 960, height: 540 };

  const aspectRatioPresetRef = useRef(workspace.plotSettings.aspectRatioPreset);
  aspectRatioPresetRef.current = workspace.plotSettings.aspectRatioPreset;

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

  const setPreviewContainerSizeRef = useRef(workspace.setPreviewContainerSize);
  setPreviewContainerSizeRef.current = workspace.setPreviewContainerSize;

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

  // Subscribe to 60fps magnetic sheet visual height updates (strictly Pipeline B mobile-sheet-flip only):
  // Zero React re-renders during 'frame' phase and immediate .cancel() of any active WAAPI FLIP;
  // commit new previewContainerSize only once when the sheet settles ('commit' phase).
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
    const presetChanged =
      prevAspectRatioPresetRef.current !== workspace.plotSettings.aspectRatioPreset;
    prevMobileSheetFlipRef.current = isMobileSheetFlip;
    prevAspectRatioPresetRef.current = workspace.plotSettings.aspectRatioPreset;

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
      //    (at portrait-mobile collapsed resting, settledMetrics retains the 48px HUD clearance shift)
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
    workspace.plotSettings.aspectRatioPreset,
    workspace.previewContainerSize?.width,
    workspace.previewContainerSize?.height,
    layout?.viewBox.width,
    layout?.viewBox.height,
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

  const initialStageTransform = useMemo(() => {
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
        dataCache,
      });
      setCrosshair(hit);
    },
    [
      dataCache,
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
    resetLocalDragState();
    onResetWindowDrag?.();
    const files = event.target.files;
    if (files && files.length > 0) {
      void workspace.loadStandaloneElectronicFiles(files);
    }
    event.target.value = '';
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (event.dataTransfer && !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    if (!dragActive) setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (event.dataTransfer && !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    const related = event.relatedTarget as Node | null;
    if (
      dragCounterRef.current === 0 ||
      related === null ||
      !event.currentTarget.contains(related)
    ) {
      resetLocalDragState();
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    resetLocalDragState();
    onResetWindowDrag?.();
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

  const compactGapLabels = {
    direct: t('header.gapDirectShort'),
    indirect: t('header.gapIndirectShort'),
    metal: t('header.gapMetalShort'),
  };

  const isSpinPolarized =
    workspace.bandData?.spinMode === 2 || workspace.dosData?.spinMode === 2;
  const activeSpinGap =
    isSpinPolarized &&
    workspace.plotSettings.spinDisplay === 'up' &&
    workspace.bandGap?.spinUp
      ? workspace.bandGap.spinUp
      : isSpinPolarized &&
          workspace.plotSettings.spinDisplay === 'down' &&
          workspace.bandGap?.spinDown
        ? workspace.bandGap.spinDown
        : workspace.bandGap?.overall ?? null;
  const totalGapPairs = Math.max(1, activeSpinGap?.degeneratePairs.length ?? 1);
  const activeGapPairIdx =
    ((workspace.plotSettings.activeGapPairIndex % totalGapPairs) + totalGapPairs) %
    totalGapPairs;

  const fullGroupTitle = workspace.groupName ?? t('electronic.panelTitle');
  const displayGroupTitle =
    formatLeafGroupName(workspace.groupName) ?? t('electronic.panelTitle');

  const loadingStatusLabel =
    workspace.progress.phase === 'reading'
      ? workspace.progress.percent !== null
        ? t('electronic.readingProgress', {
            name: workspace.progress.fileName ?? 'VASP',
            percent: workspace.progress.percent,
          })
        : t('electronic.readingFile', {
            name: workspace.progress.fileName ?? 'VASP',
          })
      : workspace.progress.percent !== null
        ? t('electronic.parsingProgress', {
            name: workspace.progress.fileName ?? 'VASP',
            percent: workspace.progress.percent,
          })
        : t('electronic.parsingFile', {
            name: workspace.progress.fileName ?? 'VASP',
          });

  const renderInPlaceLoadingBar = (isWideBar: boolean) => (
    <div
      aria-live="polite"
      data-testid="electronic-inline-progress"
      className="flex min-w-0 flex-1 items-center gap-3"
    >
      <span
        title={loadingStatusLabel}
        className={`min-w-0 shrink truncate text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-text)] tabular-nums ${
          isWideBar ? 'max-w-[300px]' : 'max-w-[168px]'
        }`}
      >
        {loadingStatusLabel}
      </span>
      <div className="h-1.5 min-w-[64px] flex-1 overflow-hidden rounded-sm bg-[var(--color-border)]">
        {workspace.progress.percent !== null ? (
          <div
            className="h-full origin-left bg-[var(--color-accent)] transition-[transform] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)]"
            style={{
              transform: `scaleX(${Math.max(0.02, Math.min(1, workspace.progress.percent / 100))})`,
            }}
          />
        ) : (
          <div className="progress-indeterminate-bar h-full bg-[var(--color-accent)]" />
        )}
      </div>
      <Button
        variant="secondary"
        size="sm"
        onClick={workspace.cancelElectronicLoad}
        data-testid="electronic-inline-cancel-btn"
        className="h-7! shrink-0 px-2.5!"
      >
        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('electronic.cancelParse')}</span>
      </Button>
    </div>
  );

  return (
    <section
      aria-label={t('electronic.canvasAria')}
      data-testid="electronic-workspace-canvas"
      data-plot-pipeline={resolvedPlotPipeline}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative z-10 flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--color-canvas)] text-[var(--color-text)] ${
        isMobileSheetFlip ? 'pb-12' : 'pb-0'
      } ${dragActive ? 'ring-2 ring-inset ring-[var(--color-accent)]' : ''}`}
    >
      {/* Intentionally omit file extension filter attribute across all file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label={t('electronic.fileInputAria')}
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* Initial empty-state load: occupy the exact same fixed-height top bar slot */}
      {!hasData && isLoading && (
        <div
          data-testid={
            headerTier === 'wide' ? 'electronic-desktop-top-bar' : 'electronic-mobile-top-bar'
          }
          data-loading="true"
          className={`flex shrink-0 flex-nowrap items-center border-b border-[var(--color-border)] bg-[var(--color-surface)] ${
            headerTier === 'wide' ? 'h-11 gap-2.5 px-5' : 'h-10 gap-2 px-3'
          }`}
        >
          {renderInPlaceLoadingBar(headerTier === 'wide')}
        </div>
      )}

      {/* Prompt-state Handle Reconnect Banner (cache miss while local folder permission is paused) */}
      {workspace.needsHandleReconnect && !isLoading && (
        <div
          role="status"
          data-testid="electronic-reconnect-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-warning)]/35 bg-[var(--color-surface-subtle)] px-4 py-2.5 text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text)] md:px-6"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 break-words">
              {t('electronic.reconnectRequiredNotice')}
            </span>
          </div>
          {onReconnectHandle && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void onReconnectHandle();
              }}
              aria-label={t('electronic.reconnectButtonAria')}
              className="shrink-0"
            >
              <span>{t('electronic.reconnectButton')}</span>
            </Button>
          )}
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

            {resolvedElectronicGroups.length > 0 && (
              <div
                data-testid="electronic-empty-groups-list"
                className="space-y-2.5 border-t border-[var(--color-border)] pt-4"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]">
                    {t('electronic.projectGroupsTitle')}
                  </p>
                  <span className="shrink-0 font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                    {t('electronic.groupCountSummary', {
                      shown: visibleElectronicGroups.length,
                      total: showAuxiliaryGroups
                        ? resolvedElectronicGroups.length
                        : primaryElectronicGroups.length,
                    })}
                  </span>
                </div>

                {/* Live keyword filter */}
                <div className="relative flex items-center">
                  <Search
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder={t('electronic.groupSearchPlaceholder')}
                    aria-label={t('electronic.groupSearchAria')}
                    className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] pl-8 pr-7 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                  />
                  {groupSearch && (
                    <button
                      type="button"
                      onClick={() => setGroupSearch('')}
                      aria-label={t('projectTree.clearSearchAria')}
                      className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Un-truncated scrollable list of all matching electronic groups */}
                <div className="max-h-[300px] overflow-y-auto divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                  {visibleElectronicGroups.length === 0 ? (
                    <p className="px-2 py-4 text-center text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
                      {t('electronic.noGroupMatches')}
                    </p>
                  ) : (
                    visibleElectronicGroups.map((group) => (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => handleEmptyGroupSelect(group)}
                        aria-label={t('electronic.loadGroupAria', { name: group.displayName })}
                        className="flex min-h-11 w-full flex-col gap-0.5 px-2.5 py-2 text-left text-[length:var(--text-body)] leading-[1.4] text-[var(--color-text)] transition-[background-color] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]"
                      >
                        <div className="flex w-full items-baseline justify-between gap-3">
                          <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                            <FolderTree
                              className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                              aria-hidden="true"
                            />
                            <span
                              title={group.displayName}
                              className="truncate text-[length:var(--text-body)] font-medium"
                            >
                              {group.displayName}
                            </span>
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
                            {group.tier === 'auxiliary' && (
                              <span className="font-sans text-[var(--color-text-muted)]">
                                {t('projectTree.auxiliaryBadge')}
                              </span>
                            )}
                            {group.hasManualOverride && (
                              <span className="font-sans text-[var(--color-accent)]">
                                {t('projectTree.manualOverrideMarker')}
                              </span>
                            )}
                            {group.capabilities.hasBand && (
                              <span title={t('projectTree.capBandTitle')}>B</span>
                            )}
                            {group.capabilities.hasDos && (
                              <span title={t('projectTree.capDosTitle')}>D</span>
                            )}
                            {group.capabilities.hasProcar && (
                              <span title={t('projectTree.capProcarTitle')}>P</span>
                            )}
                          </span>
                        </div>
                        {group.sourceSummary && (
                          <span
                            title={group.sourceSummary}
                            className="w-full truncate pl-6 font-mono text-[length:var(--text-sm)] leading-[1.35] text-[var(--color-text-muted)]"
                          >
                            {group.sourceSummary}
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>

                {/* Auxiliary calculations (SCF / Bulk) toggle */}
                {auxiliaryElectronicGroups.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]">
                      {t('projectTree.showAuxiliaryCount', {
                        count: auxiliaryElectronicGroups.length,
                      })}
                    </span>
                    <Switch
                      checked={showAuxiliaryGroups}
                      onChange={setShowAuxiliaryGroups}
                      ariaLabel={t('projectTree.showAuxiliaryToggle')}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Loaded Interactive Plot Workspace */}
      {hasData && layout && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top Instrument Bar: fixed height h-11 (wide) / h-10 (compact/medium) with in-place loading replacement (0px stage jump) */}
          {(!zenMode || isLoading) &&
            (headerTier === 'wide' ? (
              <div
                data-testid="electronic-desktop-top-bar"
                data-loading={isLoading ? 'true' : 'false'}
                className="flex h-11 shrink-0 flex-nowrap items-center justify-between gap-2.5 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {isLoading ? (
                  renderInPlaceLoadingBar(true)
                ) : (
                  <>
                    <div className="flex min-w-0 flex-nowrap items-baseline gap-2.5">
                      <h1
                        title={fullGroupTitle}
                        data-testid="electronic-desktop-group-title"
                        className="truncate text-[length:var(--text-body)] font-semibold leading-[1.4] text-[var(--color-text)]"
                      >
                        {displayGroupTitle}
                      </h1>
                      {workspace.bandGap && (
                        <span className="shrink-0 whitespace-nowrap font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                          {formatGapSummary(workspace.bandGap.overall, gapLabels)}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-nowrap items-center gap-2">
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
                          onChange={(next) =>
                            workspace.updatePlotSettings({ projectionStyle: next })
                          }
                          ariaLabel={t('electronic.projectionStyleAria')}
                          size="sm"
                        />
                      )}

                      {activeSpinGap && !activeSpinGap.isMetal && (
                        <Button
                          variant={workspace.plotSettings.showGapMarkers ? 'secondary' : 'ghost'}
                          size="sm"
                          aria-pressed={workspace.plotSettings.showGapMarkers}
                          onClick={workspace.cycleGapMarkerPair}
                          className="shrink-0"
                        >
                          <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('electronic.gapMarkersToggle')}</span>
                          <span className="font-mono text-[var(--color-text-muted)] tabular-nums">
                            {workspace.plotSettings.showGapMarkers
                              ? `${activeGapPairIdx + 1}/${totalGapPairs}`
                              : t('electronic.gapMarkersOff')}
                          </span>
                        </Button>
                      )}

                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => fileInputRef.current?.click()}
                        className="shrink-0"
                      >
                        <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('electronic.addFiles')}</span>
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div
                data-testid="electronic-mobile-top-bar"
                data-loading={isLoading ? 'true' : 'false'}
                className="flex h-10 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {isLoading ? (
                  renderInPlaceLoadingBar(false)
                ) : (
                  <>
                    <span
                      title={fullGroupTitle}
                      data-testid="electronic-mobile-group-title"
                      className="max-w-[116px] shrink-0 truncate text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--color-text)]"
                    >
                      {displayGroupTitle}
                    </span>
                    {workspace.bandGap && (
                      <span className="shrink-0 whitespace-nowrap font-mono text-[length:var(--text-sm)] font-medium leading-[1.4] text-[var(--color-accent)] tabular-nums">
                        {workspace.bandGap.overall.isMetal
                          ? compactGapLabels.metal
                          : `${workspace.bandGap.overall.gapEv.toFixed(2)} eV · ${
                              workspace.bandGap.overall.isDirect
                                ? compactGapLabels.direct
                                : compactGapLabels.indirect
                            }`}
                      </span>
                    )}
                    {hasBand && hasDos && (
                      <div className="shrink-0">
                        <SegmentedControl
                          options={layoutOptions}
                          value={layout.resolvedLayout}
                          onChange={(next) => workspace.updatePlotSettings({ layoutMode: next })}
                          ariaLabel={t('electronic.plotLayoutAria')}
                          size="sm"
                        />
                      </div>
                    )}
                    {hasBand && workspace.projectedBand && (
                      <div className="shrink-0">
                        <SegmentedControl
                          options={projectionOptions}
                          value={workspace.plotSettings.projectionStyle}
                          onChange={(next) =>
                            workspace.updatePlotSettings({ projectionStyle: next })
                          }
                          ariaLabel={t('electronic.projectionStyleAria')}
                          size="sm"
                        />
                      </div>
                    )}
                    {activeSpinGap && !activeSpinGap.isMetal && (
                      <Button
                        variant={workspace.plotSettings.showGapMarkers ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-pressed={workspace.plotSettings.showGapMarkers}
                        aria-label={t('electronic.gapMarkersToggle')}
                        title={t('electronic.gapMarkersToggle')}
                        data-testid="electronic-compact-gap-markers-btn"
                        onClick={workspace.cycleGapMarkerPair}
                        className="h-7! shrink-0 gap-1! px-2!"
                      >
                        <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="font-mono text-[length:var(--text-sm)] tabular-nums">
                          {workspace.plotSettings.showGapMarkers
                            ? `${activeGapPairIdx + 1}/${totalGapPairs}`
                            : t('electronic.gapMarkersOff')}
                        </span>
                      </Button>
                    )}
                  </>
                )}
              </div>
            ))}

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

          {/* Central Publication SVG Stage + Permanently Mounted Absolute Crosshair HUD (Zero Layout Reflow) */}
          <div
            ref={plotStageHostRef}
            data-testid="electronic-plot-stage"
            className={`relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden ${
              isMobileSheetFlip ? 'p-2' : 'px-4 pt-2.5 pb-12'
            }`}
          >
            <div
              ref={plotInnerStageRef}
              className="flex h-full w-full min-h-0 min-w-0 items-center justify-center overflow-hidden"
            >
              <ElectronicSvgPlot
                layout={layout}
                crosshair={crosshair}
                ariaLabel={t('electronic.plotSvgAria')}
                loupeAriaLabel={t('electronic.loupeAria')}
                plotSvgRef={plotSvgRef}
                initialPlotTransformCss={initialStageTransform.plotTransformCss}
                isMobileReframed={initialStageTransform.active}
                onPointerSvgMove={handlePointerSvgMove}
                onPointerSvgLeave={handlePointerSvgLeave}
                onLoupeActiveChange={setLoupeActive}
              />
            </div>

            {/* Bottom-Edge Floating Crosshair Readout Overlay (permanently mounted out of flow; fades & hides cleanly on mobile sheet open) */}
            <div
              ref={hudFloatingWrapperRef}
              data-testid="electronic-plot-hud-overlay"
              aria-hidden={initialStageTransform.hudHidden || undefined}
              style={{
                opacity: initialStageTransform.hudOpacity,
                transform: initialStageTransform.hudTransformCss,
                visibility: initialStageTransform.hudHidden ? 'hidden' : 'visible',
              }}
              className={`pointer-events-none absolute bottom-2 z-10 flex justify-center ${
                isMobileSheetFlip ? 'inset-x-2' : 'inset-x-6'
              }`}
            >
              <PlotCrosshairHud
                hit={crosshair}
                isSpinPolarized={isSpinPolarized}
                hidden={loupeActive}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
