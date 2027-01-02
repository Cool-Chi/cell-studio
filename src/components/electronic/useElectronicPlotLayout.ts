import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  computeElectronicPlotLayout,
  evaluatePlotCrosshair,
  prepareElectronicPlotDataCache,
  type ElectronicPlotDataCache,
  type ElectronicPlotInput,
  type ElectronicPlotOptions,
  type PlotCrosshairHit,
  type PlotLayoutResult,
  type PlotProjectionChannel,
  type PlotThemeMode,
  type ResolvedPlotLayoutMode,
  type UnfoldedBandData,
  type UnfoldingColorMode,
} from '../../analysis/electronic';
import type {
  ElectronicFolderInput,
  FileSystemEntryLike,
  UseElectronicWorkspaceReturn,
} from '../../hooks';
import type { FileSystemDirectoryHandleLike } from '../../project';
import { useI18n } from '../../i18n';

export interface ElectronicUnfoldingPlotOverrides {
  readonly unfoldedBand?: UnfoldedBandData | null;
  readonly showUnfolded?: boolean;
  readonly unfoldMinWeight?: number;
  readonly unfoldPointScale?: number;
  readonly unfoldColorMode?: UnfoldingColorMode;
}

export interface BuildElectronicPlotParams {
  readonly workspace: Pick<
    UseElectronicWorkspaceReturn,
    | 'bandData'
    | 'projectedBand'
    | 'dosData'
    | 'bandGap'
    | 'resolvedFermi'
    | 'plotSettings'
    | 'previewContainerSize'
  >;
  readonly theme: PlotThemeMode;
  readonly channels: readonly PlotProjectionChannel[];
  readonly labels: NonNullable<ElectronicPlotOptions['labels']>;
  readonly dataCache?: ElectronicPlotDataCache | null;
  readonly unfolding?: ElectronicUnfoldingPlotOverrides;
  /** Optional explicit SVG viewBox override (used by decoupled publication export modal). */
  readonly sizeOverride?: { readonly width: number; readonly height: number } | null;
}

export interface BuiltElectronicPlotConfig {
  readonly input: ElectronicPlotInput;
  readonly options: ElectronicPlotOptions;
}

/**
 * Pure stateless single-source builder shared by ElectronicPlotCanvas (live interactive
 * preview) and ElectronicExportModal (lossless SVG / decoupled PNG publication export),
 * guaranteeing zero parameter drift between live canvas and offline export (ADR-035, ADR-039).
 */
export function buildElectronicPlotInputsAndOptions({
  workspace,
  theme,
  channels,
  labels,
  dataCache = null,
  unfolding,
  sizeOverride = null,
}: BuildElectronicPlotParams): BuiltElectronicPlotConfig {
  const { plotSettings } = workspace;
  const effectiveContainerSize =
    sizeOverride === null && plotSettings.aspectRatioPreset === 'auto'
      ? workspace.previewContainerSize
      : null;

  return {
    input: {
      bandData: workspace.bandData,
      projectedBand: workspace.projectedBand,
      dosData: workspace.dosData,
      bandGap: workspace.bandGap,
      eFermi: workspace.resolvedFermi.eFermi,
      fermiSource: workspace.resolvedFermi.source,
    },
    options: {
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
      width: sizeOverride?.width,
      height: sizeOverride?.height,
      showGapMarkers: plotSettings.showGapMarkers,
      activeGapPairIndex: plotSettings.activeGapPairIndex,
      skipBandGap: plotSettings.skipBandGap,
      showLegend: plotSettings.showLegend,
      legendPosition: plotSettings.legendPosition,
      energyAxisTitleOverride: plotSettings.energyAxisTitleOverride,
      fontScale: plotSettings.fontScale,
      theme,
      channels,
      dataCache,
      unfoldedBand: unfolding?.unfoldedBand ?? null,
      showUnfolded: unfolding?.showUnfolded ?? false,
      unfoldMinWeight: unfolding?.unfoldMinWeight,
      unfoldPointScale: unfolding?.unfoldPointScale,
      unfoldColorMode: unfolding?.unfoldColorMode,
      labels,
    },
  };
}

function sanitizeExportFileStem(label: string): string {
  const stem = label
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return stem || 'cellstudio';
}

export interface BuildElectronicExportFilenameParams {
  readonly groupName: string | null;
  readonly resolvedLayout: ResolvedPlotLayoutMode | undefined;
  readonly isUnfolded: boolean;
  readonly format: 'svg' | 'png';
  readonly dpiPreset?: '300' | '600';
  readonly dimensions?: { readonly width: number; readonly height: number };
}

/**
 * Pure publication export filename resolver supporting folded and unfolded band suffixes
 * (`_unfolded_band` / `_unfolded_band_dos`), pixel dimension suffixes (`_960x540`),
 * and backward-compatible `dpiPreset` suffixes.
 */
export function buildElectronicExportFilename({
  groupName,
  resolvedLayout,
  isUnfolded,
  format,
  dpiPreset = '300',
  dimensions,
}: BuildElectronicExportFilenameParams): string {
  const fileStem = sanitizeExportFileStem(groupName ?? 'electronic');
  const layoutSuffix =
    resolvedLayout === 'linked'
      ? isUnfolded
        ? 'unfolded_band_dos'
        : 'band_dos'
      : resolvedLayout === 'band'
        ? isUnfolded
          ? 'unfolded_band'
          : 'band'
        : 'dos';
  if (format === 'svg') {
    return `${fileStem}_${layoutSuffix}.svg`;
  }
  if (dimensions) {
    return `${fileStem}_${layoutSuffix}_${dimensions.width}x${dimensions.height}.png`;
  }
  return `${fileStem}_${layoutSuffix}_${dpiPreset}dpi.png`;
}

export interface UseElectronicPlotLayoutOptions {
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly theme: 'light' | 'dark';
  readonly unfolding?: ElectronicUnfoldingPlotOverrides;
}

/**
 * Local 2-stage memoized plot data cache, SVG layout engine, spin-gap selector,
 * and crosshair evaluator for ElectronicPlotCanvas.
 */
export function useElectronicPlotLayout({
  workspace,
  theme,
  unfolding,
}: UseElectronicPlotLayoutOptions) {
  const { t } = useI18n();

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

  const hasUnfoldedBand = Boolean(
    unfolding?.showUnfolded &&
      unfolding.unfoldedBand &&
      unfolding.unfoldedBand.nPrimKpoints > 0 &&
      unfolding.unfoldedBand.nSuperBands > 0,
  );
  const hasBand = workspace.bandData !== null || hasUnfoldedBand;
  const hasDos = workspace.dosData !== null;
  const hasData = hasBand || hasDos;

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

  const plotLabels = useMemo<NonNullable<ElectronicPlotOptions['labels']>>(
    () => ({
      energyAxisTitle: t('electronic.energyAxisTitle'),
      absoluteEnergyAxisTitle: t('electronic.energyAxisTitleAbsolute'),
      dosAxisTitle: t('electronic.dosAxisTitle'),
      totalDosLabel: t('electronic.totalDosLabel'),
      spinUpLabel: t('electronic.gapSpinUp'),
      spinDownLabel: t('electronic.gapSpinDown'),
      directLabel: t('electronic.gapDirect'),
      indirectLabel: t('electronic.gapIndirect'),
    }),
    [t],
  );

  // Stage B (Lightweight Style & Geometry Layout): reuses Stage A smeared arrays on color drags
  const layout = useMemo<PlotLayoutResult | null>(() => {
    if (!hasData) return null;
    const { input, options } = buildElectronicPlotInputsAndOptions({
      workspace,
      theme,
      channels: plotChannels,
      labels: plotLabels,
      dataCache,
      unfolding,
    });
    return computeElectronicPlotLayout(input, options);
  }, [
    dataCache,
    hasData,
    plotChannels,
    plotLabels,
    theme,
    unfolding,
    workspace.bandData,
    workspace.bandGap,
    workspace.dosData,
    workspace.plotSettings,
    workspace.previewContainerSize,
    workspace.projectedBand,
    workspace.resolvedFermi.eFermi,
    workspace.resolvedFermi.source,
  ]);

  const evaluateCrosshairAt = useCallback(
    (svgX: number, svgY: number): PlotCrosshairHit | null => {
      if (!layout) return null;
      return evaluatePlotCrosshair(svgX, svgY, layout, {
        bandData: workspace.bandData,
        projectedBand: workspace.projectedBand,
        dosData: workspace.dosData,
        channels: plotChannels,
        spinDisplay: workspace.plotSettings.spinDisplay,
        dosSmearing: workspace.plotSettings.dosSmearing,
        dataCache,
        unfoldedBand: unfolding?.unfoldedBand ?? null,
        showUnfolded: unfolding?.showUnfolded ?? false,
        unfoldMinWeight: unfolding?.unfoldMinWeight,
      });
    },
    [
      dataCache,
      layout,
      plotChannels,
      unfolding?.showUnfolded,
      unfolding?.unfoldMinWeight,
      unfolding?.unfoldedBand,
      workspace.bandData,
      workspace.dosData,
      workspace.plotSettings.dosSmearing,
      workspace.plotSettings.spinDisplay,
      workspace.projectedBand,
    ],
  );

  const isSpinPolarized =
    (hasUnfoldedBand && unfolding?.unfoldedBand?.spinMode === 2) ||
    workspace.bandData?.spinMode === 2 ||
    workspace.dosData?.spinMode === 2;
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

  return {
    hasBand,
    hasDos,
    hasData,
    layout,
    isSpinPolarized,
    activeSpinGap,
    totalGapPairs,
    activeGapPairIdx,
    evaluateCrosshairAt,
  };
}

export interface UseCanvasFileDropOptions {
  readonly status: UseElectronicWorkspaceReturn['status'];
  readonly loadedFiles: UseElectronicWorkspaceReturn['loadedFiles'];
  readonly onResetWindowDrag?: () => void;
  readonly onLoadFiles: (files: FileList | readonly File[]) => Promise<unknown> | void;
  readonly onLoadFolder?: (input: ElectronicFolderInput) => Promise<unknown> | void;
}

/**
 * Local drag-and-drop and hidden file input controller with capture-phase global
 * safety listeners so the drop ring never gets stuck across cancelled drags.
 */
export function useCanvasFileDrop({
  status,
  loadedFiles,
  onResetWindowDrag,
  onLoadFiles,
  onLoadFolder,
}: UseCanvasFileDropOptions) {
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef<number>(0);

  const resetLocalDragState = useCallback(() => {
    dragCounterRef.current = 0;
    setDragActive(false);
  }, []);

  useEffect(() => {
    resetLocalDragState();
  }, [status, loadedFiles, resetLocalDragState]);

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

  const handleTriggerAddFiles = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    resetLocalDragState();
    onResetWindowDrag?.();
    const files = event.target.files;
    if (files && files.length > 0) {
      void onLoadFiles(files);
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

    const filesSnapshot = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];

    if (onLoadFolder && event.dataTransfer?.items) {
      const handlePromises: Promise<unknown>[] = [];
      const entries: FileSystemEntryLike[] = [];
      for (let i = 0; i < event.dataTransfer.items.length; i += 1) {
        const item = event.dataTransfer.items[i] as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<unknown>;
          webkitGetAsEntry?: () => FileSystemEntryLike | null;
        };
        if (typeof item?.getAsFileSystemHandle === 'function') {
          try {
            handlePromises.push(item.getAsFileSystemHandle().catch(() => null));
          } catch {
            // Ignore unsupported handle extraction
          }
        }
        const entry =
          typeof item?.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
        if (entry) {
          entries.push(entry);
        }
      }

      if (handlePromises.length > 0) {
        void (async () => {
          const resolved = await Promise.all(handlePromises);
          const directoryHandles = resolved.filter(
            (h): h is FileSystemDirectoryHandleLike =>
              Boolean(
                h &&
                  typeof h === 'object' &&
                  (h as { readonly kind?: unknown }).kind === 'directory',
              ),
          );
          if (directoryHandles.length > 0) {
            void onLoadFolder({ kind: 'directory-handles', handles: directoryHandles });
            return;
          }
          if (entries.some((entry) => entry.isDirectory)) {
            void onLoadFolder({ kind: 'entries', entries });
            return;
          }
          if (filesSnapshot.length > 0) {
            void onLoadFiles(filesSnapshot);
          }
        })();
        return;
      }

      if (entries.some((entry) => entry.isDirectory)) {
        void onLoadFolder({ kind: 'entries', entries });
        return;
      }
    }

    if (filesSnapshot.length > 0) {
      void onLoadFiles(filesSnapshot);
    }
  };

  return {
    dragActive,
    fileInputRef,
    handleTriggerAddFiles,
    handleFileChange,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}

