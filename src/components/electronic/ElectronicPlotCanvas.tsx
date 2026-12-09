import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MutableRefObject,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  computeElectronicPlotLayout,
  evaluatePlotCrosshair,
  prepareElectronicPlotDataCache,
  type BandProjectionStyle,
  type PlotCrosshairHit,
  type PlotLayoutMode,
  type PlotLayoutResult,
  type PlotProjectionChannel,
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
import type { MobileSheetSnap } from '../RightPanelShell';
import { Button } from '../ui';
import { ElectronicCanvasTopBar } from './ElectronicCanvasTopBar';
import { ElectronicEmptyState } from './ElectronicEmptyState';
import { PlotCrosshairHud } from './PlotCrosshairHud';
import { usePlotMobileFlip } from './usePlotMobileFlip';
import {
  resolveLoupePointerConfig,
  shouldDismissTouchCrosshair,
  usePlotPointerLoupe,
  type LoupePointerConfig,
  type PlotPointerKind,
} from './usePlotPointerLoupe';

export {
  resolveLoupePointerConfig,
  shouldDismissTouchCrosshair,
  type LoupePointerConfig,
  type PlotPointerKind,
};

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
  readonly plotSvgRef?: MutableRefObject<SVGSVGElement | null>;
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
  const {
    loupeActive,
    loupeMetrics,
    setSvgElementRef,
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

  const { viewBox, colors, bandPanel, dosPanel } = layout;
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
          <ElectronicPlotScene layout={layout} clipPrefix="live" />

          {/* Interactive Crosshair Overlay (hidden while magnifier loupe is active) */}
          {crosshair && !loupeActive && (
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
 * SVG paths, live crosshair snapping, circular 2.5x vector magnifier loupe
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef<number>(0);

  const resetLocalDragState = useCallback(() => {
    dragCounterRef.current = 0;
    setDragActive(false);
  }, []);

  const resolvedElectronicGroups = useMemo<readonly ElectronicGroup[]>(() => {
    if (electronicGroups) return electronicGroups;
    if (!projectIndex) return [];
    return buildElectronicGroups(projectIndex);
  }, [electronicGroups, projectIndex]);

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
    [onSelectElectronicGroup, onSelectProjectGroup, projectIndex, workspace.loadElectronicFromGroup],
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

  const {
    plotStageHostRef,
    plotInnerStageRef,
    plotSvgRef,
    hudFloatingWrapperRef,
    initialStageTransform,
  } = usePlotMobileFlip({
    isMobileSheetFlip,
    mobileSheetSnap,
    aspectRatioPreset: workspace.plotSettings.aspectRatioPreset,
    hasData,
    previewContainerSize: workspace.previewContainerSize,
    viewBox: layout?.viewBox ?? null,
    setPreviewContainerSize: workspace.setPreviewContainerSize,
    getInitialBottomInset,
    registerBottomInsetListener,
  });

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

  const handleTriggerAddFiles = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleChangeLayoutMode = useCallback(
    (next: PlotLayoutMode) => {
      workspace.updatePlotSettings({ layoutMode: next });
    },
    [workspace.updatePlotSettings],
  );

  const handleChangeProjectionStyle = useCallback(
    (next: BandProjectionStyle) => {
      workspace.updatePlotSettings({ projectionStyle: next });
    },
    [workspace.updatePlotSettings],
  );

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
        <ElectronicCanvasTopBar
          headerTier={headerTier}
          hasData={false}
          isLoading={isLoading}
          zenMode={zenMode}
          progress={workspace.progress}
          groupName={workspace.groupName}
          bandGap={workspace.bandGap}
          activeSpinGap={activeSpinGap}
          hasBand={hasBand}
          hasDos={hasDos}
          hasProjectedBand={workspace.projectedBand !== null}
          resolvedLayout={null}
          projectionStyle={workspace.plotSettings.projectionStyle}
          showGapMarkers={workspace.plotSettings.showGapMarkers}
          activeGapPairIdx={activeGapPairIdx}
          totalGapPairs={totalGapPairs}
          onCancelLoad={workspace.cancelElectronicLoad}
          onChangeLayoutMode={handleChangeLayoutMode}
          onChangeProjectionStyle={handleChangeProjectionStyle}
          onCycleGapMarkerPair={workspace.cycleGapMarkerPair}
          onTriggerAddFiles={handleTriggerAddFiles}
        />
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
        <ElectronicEmptyState
          electronicGroups={resolvedElectronicGroups}
          onSelectFilesClick={handleTriggerAddFiles}
          onSelectGroup={handleEmptyGroupSelect}
        />
      )}

      {/* Loaded Interactive Plot Workspace */}
      {hasData && layout && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ElectronicCanvasTopBar
            headerTier={headerTier}
            hasData={true}
            isLoading={isLoading}
            zenMode={zenMode}
            progress={workspace.progress}
            groupName={workspace.groupName}
            bandGap={workspace.bandGap}
            activeSpinGap={activeSpinGap}
            hasBand={hasBand}
            hasDos={hasDos}
            hasProjectedBand={workspace.projectedBand !== null}
            resolvedLayout={layout.resolvedLayout}
            projectionStyle={workspace.plotSettings.projectionStyle}
            showGapMarkers={workspace.plotSettings.showGapMarkers}
            activeGapPairIdx={activeGapPairIdx}
            totalGapPairs={totalGapPairs}
            onCancelLoad={workspace.cancelElectronicLoad}
            onChangeLayoutMode={handleChangeLayoutMode}
            onChangeProjectionStyle={handleChangeProjectionStyle}
            onCycleGapMarkerPair={workspace.cycleGapMarkerPair}
            onTriggerAddFiles={handleTriggerAddFiles}
          />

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
