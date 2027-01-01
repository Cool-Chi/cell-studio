import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type {
  BandProjectionStyle,
  PlotCrosshairHit,
  PlotLayoutMode,
  PlotLegendPosition,
  UnfoldedBandData,
  UnfoldingColorMode,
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
import {
  ElectronicCanvasTopBar,
  type ElectronicCanvasTopBarProps,
} from './ElectronicCanvasTopBar';
import { ElectronicEmptyState } from './ElectronicEmptyState';
import { PlotSvgStage } from './layers/PlotSvgStage';
import { PlotCrosshairHud } from './PlotCrosshairHud';
import {
  useCanvasFileDrop,
  useElectronicPlotLayout,
  type ElectronicUnfoldingPlotOverrides,
} from './useElectronicPlotLayout';
import { usePlotMobileFlip } from './usePlotMobileFlip';
import {
  resolveLoupePointerConfig,
  shouldDismissTouchCrosshair,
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
  readonly unfoldedBand?: UnfoldedBandData | null;
  readonly showUnfolded?: boolean;
  readonly unfoldMinWeight?: number;
  readonly unfoldPointScale?: number;
  readonly unfoldColorMode?: UnfoldingColorMode;
}

/**
 * Interactive Band Structure & Density of States plot canvas (M10).
 *
 * Renders the headless SVG layout 1:1 with 2-stage memoized data caching, batched
 * SVG paths, live crosshair snapping, circular 2.5x vector magnifier loupe
 * (desktop Shift-hold / pen / mobile long-press), empty-state dual-track drop zone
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
  unfoldedBand,
  showUnfolded,
  unfoldMinWeight,
  unfoldPointScale,
  unfoldColorMode,
}: ElectronicPlotCanvasProps) {
  const { t } = useI18n();
  const isMobileSheetFlip = plotPipeline
    ? plotPipeline === 'mobile-sheet-flip'
    : isPortraitMobileSheet;
  const resolvedPlotPipeline: ElectronicPlotPipeline = isMobileSheetFlip
    ? 'mobile-sheet-flip'
    : 'desktop-resize';

  const [crosshair, setCrosshair] = useState<PlotCrosshairHit | null>(null);
  const [loupeActive, setLoupeActive] = useState(false);

  const {
    dragActive,
    fileInputRef,
    handleTriggerAddFiles,
    handleFileChange,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = useCanvasFileDrop({
    status: workspace.status,
    loadedFiles: workspace.loadedFiles,
    onResetWindowDrag,
    onLoadFiles: workspace.loadStandaloneElectronicFiles,
    onLoadFolder: workspace.loadElectronicFolder,
  });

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

  const isUnfoldingRunning =
    workspace.unfoldingStatus === 'computing' || workspace.progress.phase === 'unfolding';
  const isLoading =
    workspace.status === 'loading' ||
    workspace.progress.active ||
    workspace.unfoldingStatus === 'computing';

  const resolvedUnfoldedBand =
    unfoldedBand !== undefined ? unfoldedBand : workspace.unfoldedBand;
  const resolvedShowUnfolded =
    showUnfolded !== undefined ? showUnfolded : workspace.plotSettings.showUnfolded;
  const resolvedUnfoldMinWeight =
    unfoldMinWeight !== undefined
      ? unfoldMinWeight
      : workspace.plotSettings.unfoldMinWeight;
  const resolvedUnfoldPointScale =
    unfoldPointScale !== undefined
      ? unfoldPointScale
      : workspace.plotSettings.unfoldPointScale;
  const resolvedUnfoldColorMode =
    unfoldColorMode !== undefined
      ? unfoldColorMode
      : workspace.plotSettings.unfoldColorMode;

  const unfoldingOverrides = useMemo<ElectronicUnfoldingPlotOverrides>(
    () => ({
      unfoldedBand: resolvedUnfoldedBand,
      showUnfolded: resolvedShowUnfolded,
      unfoldMinWeight: resolvedUnfoldMinWeight,
      unfoldPointScale: resolvedUnfoldPointScale,
      unfoldColorMode: resolvedUnfoldColorMode,
    }),
    [
      resolvedUnfoldedBand,
      resolvedShowUnfolded,
      resolvedUnfoldMinWeight,
      resolvedUnfoldPointScale,
      resolvedUnfoldColorMode,
    ],
  );

  const {
    hasBand,
    hasDos,
    hasData,
    layout,
    isSpinPolarized,
    activeSpinGap,
    totalGapPairs,
    activeGapPairIdx,
    evaluateCrosshairAt,
  } = useElectronicPlotLayout({
    workspace,
    theme,
    unfolding: unfoldingOverrides,
  });

  // Clear stale crosshair whenever active electronic tab, dataset, unfolding mode, or layout changes
  useEffect(() => {
    setCrosshair(null);
  }, [
    workspace.activeElectronicTabId,
    workspace.groupId,
    workspace.bandData,
    workspace.dosData,
    resolvedUnfoldedBand,
    resolvedShowUnfolded,
    layout?.resolvedLayout,
  ]);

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
      const hit = evaluateCrosshairAt(svgX, svgY);
      if (layout) {
        setCrosshair(hit);
      }
    },
    [evaluateCrosshairAt, layout],
  );

  const handlePointerSvgLeave = useCallback(() => {
    setCrosshair(null);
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

  const handleLegendCommitPosition = useCallback(
    (legendPosition: PlotLegendPosition) => {
      workspace.updatePlotSettings({ legendPosition });
    },
    [workspace.updatePlotSettings],
  );

  const sharedTopBarProps: Omit<
    ElectronicCanvasTopBarProps,
    'hasData' | 'resolvedLayout'
  > = {
    headerTier,
    isLoading,
    zenMode,
    progress: workspace.progress,
    groupName: workspace.groupName,
    activeSpinGap,
    hasBand,
    hasDos,
    hasProjectedBand: workspace.projectedBand !== null,
    projectionStyle: workspace.plotSettings.projectionStyle,
    showGapMarkers: workspace.plotSettings.showGapMarkers,
    activeGapPairIdx,
    totalGapPairs,
    onCancelLoad: isUnfoldingRunning
      ? workspace.cancelBandUnfolding
      : workspace.cancelElectronicLoad,
    onChangeLayoutMode: handleChangeLayoutMode,
    onChangeProjectionStyle: handleChangeProjectionStyle,
    onCycleGapMarkerPair: workspace.cycleGapMarkerPair,
  };

  return (
    <section
      aria-label={t('electronic.canvasAria')}
      data-testid="electronic-workspace-canvas"
      data-plot-pipeline={resolvedPlotPipeline}
      data-electronic-status={workspace.status}
      data-plot-ready={workspace.status === 'ready' && Boolean(layout) ? 'true' : 'false'}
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
          {...sharedTopBarProps}
          hasData={false}
          resolvedLayout={null}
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
            {...sharedTopBarProps}
            hasData={true}
            resolvedLayout={layout.resolvedLayout}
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
              <PlotSvgStage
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
                onLegendCommitPosition={handleLegendCommitPosition}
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
