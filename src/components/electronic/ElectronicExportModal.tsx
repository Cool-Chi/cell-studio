import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, FileCode2, FileImage, Loader2 } from 'lucide-react';
import {
  buildStandaloneSvgString,
  computeElectronicPlotLayout,
  type ElectronicPlotOptions,
  type PlotLayoutResult,
  type PlotProjectionChannel,
  type PlotThemeMode,
  type UnfoldedBandData,
  type UnfoldingColorMode,
} from '../../analysis/electronic';
import type { UseElectronicWorkspaceReturn } from '../../hooks';
import { useI18n } from '../../i18n';
import {
  DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET,
  IMAGE_EXPORT_RESOLUTION_MATRIX,
  MAX_CUSTOM_EXPORT_DIMENSION,
  MIN_CUSTOM_EXPORT_DIMENSION,
  resolveExportDimensions,
  type ImageExportAspectRatio,
  type ImageExportDimensions,
  type ImageExportFormat,
  type ImageExportResolutionTier,
} from '../../io';
import { downloadBlobFile, downloadTextFile } from '../../platform';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  type SegmentedControlOption,
} from '../ui';
import {
  buildElectronicExportFilename,
  buildElectronicPlotInputsAndOptions,
  type ElectronicUnfoldingPlotOverrides,
} from './useElectronicPlotLayout';

export interface ElectronicExportModalProps {
  readonly open?: boolean;
  readonly workspace: UseElectronicWorkspaceReturn;
  readonly appTheme: 'light' | 'dark';
  readonly onClose: () => void;
  readonly unfoldedBand?: UnfoldedBandData | null;
  readonly showUnfolded?: boolean;
  readonly unfoldMinWeight?: number;
  readonly unfoldPointScale?: number;
  readonly unfoldColorMode?: UnfoldingColorMode;
}

type ExportBackgroundMode = 'publication-light' | 'current' | 'transparent';

const CUSTOM_VIEWBOX_ANCHOR_EDGE = 960;
const MIN_PLOT_VIEWBOX_WIDTH = 420;
const MIN_PLOT_VIEWBOX_HEIGHT = 320;

/**
 * Pure helper mapping decoupled export aspect ratio + pixel target dimensions to a
 * publication-scale SVG viewBox. Standard ratios align 1:1 with the `low` tier
 * matrix (`800x800`, `960x540`, `800x600`, `900x600`) so default low-res PNG output
 * stays 1:1 pixel sharp and Low/Medium/High tiers preserve identical typography scale.
 */
export function resolveElectronicExportViewBox(
  aspectRatio: ImageExportAspectRatio,
  targetDimensions: ImageExportDimensions,
): ImageExportDimensions {
  if (aspectRatio !== 'custom') {
    return IMAGE_EXPORT_RESOLUTION_MATRIX[aspectRatio].low;
  }

  const safeW = Math.max(1, targetDimensions.width);
  const safeH = Math.max(1, targetDimensions.height);
  const ratio = safeW / safeH;

  let width: number;
  let height: number;
  if (ratio >= 1) {
    width = CUSTOM_VIEWBOX_ANCHOR_EDGE;
    height = Math.round(width / ratio);
    if (height < MIN_PLOT_VIEWBOX_HEIGHT) {
      height = MIN_PLOT_VIEWBOX_HEIGHT;
      width = Math.round(height * ratio);
    }
  } else {
    height = CUSTOM_VIEWBOX_ANCHOR_EDGE;
    width = Math.round(height * ratio);
    if (width < MIN_PLOT_VIEWBOX_WIDTH) {
      width = MIN_PLOT_VIEWBOX_WIDTH;
      height = Math.round(width / ratio);
    }
  }

  return {
    width: Math.max(MIN_PLOT_VIEWBOX_WIDTH, width),
    height: Math.max(MIN_PLOT_VIEWBOX_HEIGHT, height),
  };
}

function parseDraftPixelEdge(raw: string): number | undefined {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
}

async function rasterizeSvgToPngBlob(
  svgString: string,
  targetWidth: number,
  targetHeight: number,
  opaqueBackground: string | null,
): Promise<Blob> {
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode SVG for PNG export.'));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D canvas context is unavailable.');
      }

      if (opaqueBackground !== null) {
        ctx.fillStyle = opaqueBackground;
        ctx.fillRect(0, 0, targetWidth, targetHeight);
      }
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      const pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to encode PNG blob.'));
          }
        }, 'image/png');
      });

      return pngBlob;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export function ElectronicExportModal({
  open = true,
  workspace,
  appTheme,
  onClose,
  unfoldedBand,
  showUnfolded,
  unfoldMinWeight,
  unfoldPointScale,
  unfoldColorMode,
}: ElectronicExportModalProps) {
  const { t } = useI18n();
  const [format, setFormat] = useState<ImageExportFormat>(
    DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET.format,
  );
  const [backgroundMode, setBackgroundMode] =
    useState<ExportBackgroundMode>('publication-light');
  const [aspectRatio, setAspectRatio] = useState<ImageExportAspectRatio>(
    DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET.aspectRatio,
  );
  const [resolutionTier, setResolutionTier] = useState<ImageExportResolutionTier>(
    DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET.resolutionTier,
  );
  const [customWidthDraft, setCustomWidthDraft] = useState<string>(
    String(IMAGE_EXPORT_RESOLUTION_MATRIX['16:9'].low.width),
  );
  const [customHeightDraft, setCustomHeightDraft] = useState<string>(
    String(IMAGE_EXPORT_RESOLUTION_MATRIX['16:9'].low.height),
  );
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const openRef = useRef<boolean>(open);
  openRef.current = open;
  const exportSeqRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      exportSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      exportSeqRef.current += 1;
      setIsExporting(false);
      setErrorMessage(null);
    }
  }, [open]);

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

  const hasUnfoldedBand = Boolean(
    resolvedShowUnfolded &&
      resolvedUnfoldedBand &&
      resolvedUnfoldedBand.nPrimKpoints > 0 &&
      resolvedUnfoldedBand.nSuperBands > 0,
  );
  const hasData =
    workspace.bandData !== null || workspace.dosData !== null || hasUnfoldedBand;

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

  const resolvedPlotTheme: PlotThemeMode =
    backgroundMode === 'publication-light'
      ? 'publication-light'
      : backgroundMode === 'transparent'
        ? 'transparent'
        : appTheme;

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

  const effectiveResolutionTier: ImageExportResolutionTier =
    aspectRatio === 'custom' ? 'custom' : resolutionTier;

  const resolvedDimensions = useMemo(
    () =>
      resolveExportDimensions({
        aspectRatio,
        resolutionTier: effectiveResolutionTier,
        customWidth: parseDraftPixelEdge(customWidthDraft),
        customHeight: parseDraftPixelEdge(customHeightDraft),
      }),
    [aspectRatio, customHeightDraft, customWidthDraft, effectiveResolutionTier],
  );

  const exportViewBox = useMemo(
    () => resolveElectronicExportViewBox(aspectRatio, resolvedDimensions),
    [aspectRatio, resolvedDimensions],
  );

  const exportLayout = useMemo<PlotLayoutResult | null>(() => {
    if (!hasData) return null;
    const { input, options } = buildElectronicPlotInputsAndOptions({
      workspace,
      theme: resolvedPlotTheme,
      channels: plotChannels,
      labels: plotLabels,
      unfolding: unfoldingOverrides,
      sizeOverride: exportViewBox,
    });
    return computeElectronicPlotLayout(input, options);
  }, [
    exportViewBox,
    hasData,
    plotChannels,
    plotLabels,
    resolvedPlotTheme,
    unfoldingOverrides,
    workspace.bandData,
    workspace.bandGap,
    workspace.dosData,
    workspace.plotSettings,
    workspace.previewContainerSize,
    workspace.projectedBand,
    workspace.resolvedFermi.eFermi,
    workspace.resolvedFermi.source,
  ]);

  const svgString = useMemo<string | null>(() => {
    if (!exportLayout) return null;
    return buildStandaloneSvgString(exportLayout);
  }, [exportLayout]);

  useEffect(() => {
    if (!svgString) {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setPreviewUrl(null);
      return;
    }

    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const nextUrl = URL.createObjectURL(blob);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);

    return () => {
      if (previewUrlRef.current === nextUrl) {
        URL.revokeObjectURL(nextUrl);
        previewUrlRef.current = null;
      }
    };
  }, [svgString]);

  const handleAspectRatioChange = (next: ImageExportAspectRatio) => {
    if (next === 'custom' && aspectRatio !== 'custom') {
      setCustomWidthDraft(String(resolvedDimensions.width));
      setCustomHeightDraft(String(resolvedDimensions.height));
    }
    setAspectRatio(next);
  };

  const handleResolutionTierChange = (next: ImageExportResolutionTier) => {
    if (next === 'custom' && resolutionTier !== 'custom') {
      setCustomWidthDraft(String(resolvedDimensions.width));
      setCustomHeightDraft(String(resolvedDimensions.height));
    }
    setResolutionTier(next);
  };

  const outputFilename = buildElectronicExportFilename({
    groupName: workspace.groupName,
    resolvedLayout: exportLayout?.resolvedLayout,
    isUnfolded: Boolean(exportLayout?.bandPanel?.isUnfolded),
    format,
    dimensions: format === 'png' ? resolvedDimensions : undefined,
  });

  const formatOptions = useMemo<readonly SegmentedControlOption<ImageExportFormat>[]>(
    () => [
      {
        value: 'png',
        label: t('electronic.exportFormatPng'),
        icon: <FileImage className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
      {
        value: 'svg',
        label: t('electronic.exportFormatSvg'),
        icon: <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
      },
    ],
    [t],
  );

  const backgroundOptions = useMemo<readonly SegmentedControlOption<ExportBackgroundMode>[]>(
    () => [
      { value: 'publication-light', label: t('electronic.exportBgPublication') },
      { value: 'current', label: t('electronic.exportBgCurrent') },
      { value: 'transparent', label: t('electronic.exportBgTransparent') },
    ],
    [t],
  );

  const aspectRatioOptions = useMemo<
    readonly SegmentedControlOption<ImageExportAspectRatio>[]
  >(
    () => [
      { value: '1:1', label: t('imageExport.aspect1x1') },
      { value: '4:3', label: t('imageExport.aspect4x3') },
      { value: '16:9', label: t('imageExport.aspect16x9') },
      { value: '3:2', label: t('imageExport.aspect3x2') },
      { value: 'custom', label: t('imageExport.aspectCustom') },
    ],
    [t],
  );

  const resolutionTierOptions = useMemo<
    readonly SegmentedControlOption<ImageExportResolutionTier>[]
  >(
    () => [
      { value: 'low', label: t('imageExport.tierLow') },
      { value: 'medium', label: t('imageExport.tierMedium') },
      { value: 'high', label: t('imageExport.tierHigh') },
      { value: 'custom', label: t('imageExport.tierCustom') },
    ],
    [t],
  );

  const handleDownload = async () => {
    if (!svgString || !exportLayout) return;
    const seq = ++exportSeqRef.current;
    const isActive = () =>
      mountedRef.current && openRef.current && exportSeqRef.current === seq;

    setErrorMessage(null);
    setIsExporting(true);
    try {
      if (format === 'svg') {
        downloadTextFile(svgString, outputFilename, 'image/svg+xml;charset=utf-8');
      } else {
        const pngBlob = await rasterizeSvgToPngBlob(
          svgString,
          resolvedDimensions.width,
          resolvedDimensions.height,
          exportLayout.colors.background,
        );
        if (!isActive()) return;
        downloadBlobFile(pngBlob, outputFilename);
      }
    } catch (err) {
      if (!isActive()) return;
      setErrorMessage(
        err instanceof Error ? err.message : t('electronic.exportFailedFallback'),
      );
    } finally {
      if (isActive()) {
        setIsExporting(false);
      }
    }
  };

  const dimsReadout =
    format === 'svg' && exportLayout
      ? t('electronic.exportDimsSvg', {
          width: exportLayout.viewBox.width,
          height: exportLayout.viewBox.height,
        })
      : t('imageExport.dimsPx', {
          width: resolvedDimensions.width,
          height: resolvedDimensions.height,
        });

  const showCustomDimensionInputs =
    aspectRatio === 'custom' || (format === 'png' && resolutionTier === 'custom');

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('electronic.exportModalTitle')}
      size="lg"
      closeLabel={t('electronic.exportCloseLabel')}
      footerLeading={
        <span
          data-testid="electronic-export-filename"
          className="block truncate font-mono tabular-nums"
          title={outputFilename}
        >
          {outputFilename}
        </span>
      }
      secondaryActions={
        <Button variant="secondary" size="md" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
      primaryAction={
        <Button
          variant="primary"
          size="md"
          disabled={!svgString || isExporting}
          onClick={() => void handleDownload()}
        >
          {isExporting ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {isExporting
              ? t('electronic.exportRendering')
              : format === 'svg'
                ? t('electronic.exportDownloadSvg')
                : t('electronic.exportDownloadPng')}
          </span>
        </Button>
      }
      bodyClassName="space-y-4"
    >
      {/* Format & Background */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="space-y-2">
          <SectionHeader divider={false} title={t('electronic.exportFormatTitle')} />
          <SegmentedControl
            options={formatOptions}
            value={format}
            onChange={setFormat}
            ariaLabel={t('electronic.exportFormatAria')}
            size="sm"
            fullWidth
          />
        </section>

        <section className="space-y-2">
          <SectionHeader
            divider={false}
            title={t('electronic.exportBackgroundTitle')}
          />
          <SegmentedControl
            options={backgroundOptions}
            value={backgroundMode}
            onChange={setBackgroundMode}
            ariaLabel={t('electronic.exportBackgroundAria')}
            size="sm"
            fullWidth
          />
        </section>
      </div>

      {/* Decoupled Output Aspect Ratio (Modal-local state only) */}
      <section className="space-y-2">
        <SectionHeader
          divider={false}
          title={t('imageExport.aspectRatioTitle')}
          action={
            format === 'svg' ? (
              <span
                data-testid="electronic-export-dims-readout"
                className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
              >
                {dimsReadout}
              </span>
            ) : undefined
          }
        />
        <SegmentedControl
          options={aspectRatioOptions}
          value={aspectRatio}
          onChange={handleAspectRatioChange}
          ariaLabel={t('imageExport.aspectRatioAria')}
          size="sm"
          fullWidth
          className="[&>button]:px-1.5! sm:[&>button]:px-2.5!"
        />
      </section>

      {/* Decoupled PNG Resolution Tier (hidden in SVG vector mode) */}
      {format === 'png' && (
        <section className="space-y-2">
          <SectionHeader
            divider={false}
            title={t('imageExport.resolutionTitle')}
            action={
              <span
                data-testid="electronic-export-dims-readout"
                className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
              >
                {dimsReadout}
              </span>
            }
          />
          {aspectRatio !== 'custom' && (
            <SegmentedControl
              options={resolutionTierOptions}
              value={resolutionTier}
              onChange={handleResolutionTierChange}
              ariaLabel={t('imageExport.resolutionAria')}
              size="sm"
              fullWidth
            />
          )}
        </section>
      )}

      {/* Custom Pixel Inputs (Width x Height) */}
      {showCustomDimensionInputs && (
        <div
          data-testid="electronic-export-custom-dims"
          className="grid grid-cols-2 gap-3"
        >
          <div className="space-y-1">
            <label
              htmlFor="electronic-export-custom-width"
              className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]"
            >
              {t('imageExport.customWidthLabel')}
            </label>
            <input
              id="electronic-export-custom-width"
              type="number"
              inputMode="numeric"
              min={MIN_CUSTOM_EXPORT_DIMENSION}
              max={MAX_CUSTOM_EXPORT_DIMENSION}
              step={1}
              value={customWidthDraft}
              onChange={(e) => setCustomWidthDraft(e.target.value)}
              aria-label={t('imageExport.customWidthAria')}
              data-testid="electronic-export-custom-width"
              className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="electronic-export-custom-height"
              className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]"
            >
              {t('imageExport.customHeightLabel')}
            </label>
            <input
              id="electronic-export-custom-height"
              type="number"
              inputMode="numeric"
              min={MIN_CUSTOM_EXPORT_DIMENSION}
              max={MAX_CUSTOM_EXPORT_DIMENSION}
              step={1}
              value={customHeightDraft}
              onChange={(e) => setCustomHeightDraft(e.target.value)}
              aria-label={t('imageExport.customHeightAria')}
              data-testid="electronic-export-custom-height"
              className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
            />
          </div>
        </div>
      )}

      {/* Publication Light explanation */}
      {backgroundMode === 'publication-light' && (
        <p className="text-[length:var(--text-sm)] leading-[1.45] text-[var(--color-text-muted)]">
          {t('electronic.exportPubLightNote')}
        </p>
      )}

      {/* Error Notice */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Live Preview */}
      <section className="space-y-2">
        <SectionHeader
          title={t('electronic.exportPreviewTitle')}
          action={
            <span className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {dimsReadout}
            </span>
          }
        />

        <div
          className="flex items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] p-3"
          style={
            backgroundMode === 'transparent'
              ? {
                  backgroundImage:
                    'linear-gradient(45deg, var(--color-surface-subtle) 25%, transparent 25%), linear-gradient(-45deg, var(--color-surface-subtle) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--color-surface-subtle) 75%), linear-gradient(-45deg, transparent 75%, var(--color-surface-subtle) 75%)',
                  backgroundSize: '16px 16px',
                  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                }
              : {
                  backgroundColor:
                    exportLayout?.colors.background ?? 'var(--color-surface-subtle)',
                }
          }
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={t('electronic.exportPreviewAlt')}
              className="max-h-[340px] w-full object-contain"
            />
          ) : (
            <div className="py-12 text-[length:var(--text-sm)] text-[var(--color-text-muted)]">
              {t('electronic.emptyTitle')}
            </div>
          )}
        </div>
      </section>
    </ModalShell>
  );
}
