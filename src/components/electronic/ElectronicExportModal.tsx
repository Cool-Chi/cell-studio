import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Loader2 } from 'lucide-react';
import {
  buildStandaloneSvgString,
  computeElectronicPlotLayout,
  type ElectronicPlotOptions,
  type PlotAspectRatioPreset,
  type PlotLayoutResult,
  type PlotProjectionChannel,
  type PlotThemeMode,
  type UnfoldedBandData,
  type UnfoldingColorMode,
} from '../../analysis/electronic';
import type { UseElectronicWorkspaceReturn } from '../../hooks';
import { useI18n } from '../../i18n';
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

type ExportFormat = 'svg' | 'png';
type ExportBackgroundMode = 'publication-light' | 'current' | 'transparent';
type PngDpiPreset = '300' | '600';

const DPI_TARGET_WIDTH: Record<PngDpiPreset, number> = {
  '300': 2400,
  '600': 4800,
};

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
  const [format, setFormat] = useState<ExportFormat>('svg');
  const [backgroundMode, setBackgroundMode] =
    useState<ExportBackgroundMode>('publication-light');
  const [dpiPreset, setDpiPreset] = useState<PngDpiPreset>('300');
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

  const exportLayout = useMemo<PlotLayoutResult | null>(() => {
    if (!hasData) return null;
    const { input, options } = buildElectronicPlotInputsAndOptions({
      workspace,
      theme: resolvedPlotTheme,
      channels: plotChannels,
      labels: plotLabels,
      unfolding: unfoldingOverrides,
    });
    return computeElectronicPlotLayout(input, options);
  }, [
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

  const pngDimensions = useMemo(() => {
    if (!exportLayout) {
      return { width: 2400, height: 1400 };
    }
    const targetW = DPI_TARGET_WIDTH[dpiPreset];
    const ratio = exportLayout.viewBox.height / Math.max(1, exportLayout.viewBox.width);
    return {
      width: targetW,
      height: Math.max(1, Math.round(targetW * ratio)),
    };
  }, [dpiPreset, exportLayout]);

  const outputFilename = buildElectronicExportFilename({
    groupName: workspace.groupName,
    resolvedLayout: exportLayout?.resolvedLayout,
    isUnfolded: Boolean(exportLayout?.bandPanel?.isUnfolded),
    format,
    dpiPreset,
  });

  const formatOptions = useMemo<readonly SegmentedControlOption<ExportFormat>[]>(
    () => [
      { value: 'svg', label: t('electronic.exportFormatSvg') },
      { value: 'png', label: t('electronic.exportFormatPng') },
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

  const dpiOptions = useMemo<readonly SegmentedControlOption<PngDpiPreset>[]>(
    () => [
      { value: '300', label: t('electronic.exportDpi300') },
      { value: '600', label: t('electronic.exportDpi600') },
    ],
    [t],
  );

  const aspectRatioOptions = useMemo<
    readonly SegmentedControlOption<PlotAspectRatioPreset>[]
  >(
    () => [
      { value: 'auto', label: t('electronic.aspectAuto') },
      { value: '16:9', label: t('electronic.aspect16x9') },
      { value: '4:3', label: t('electronic.aspect4x3') },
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
          pngDimensions.width,
          pngDimensions.height,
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
      : t('electronic.exportDimsPng', {
          width: pngDimensions.width,
          height: pngDimensions.height,
          dpi: dpiPreset,
        });

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('electronic.exportModalTitle')}
      size="lg"
      closeLabel={t('electronic.exportCloseLabel')}
      footerLeading={
        <span className="block truncate font-mono tabular-nums" title={outputFilename}>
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
      {/* Format, Aspect Ratio & Background */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
          <SectionHeader divider={false} title={t('electronic.aspectRatioLabel')} />
          <SegmentedControl
            options={aspectRatioOptions}
            value={workspace.plotSettings.aspectRatioPreset}
            onChange={(next) => workspace.updatePlotSettings({ aspectRatioPreset: next })}
            ariaLabel={t('electronic.aspectRatioAria')}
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

      {format === 'png' && (
        <section className="space-y-2">
          <SectionHeader
            divider={false}
            title={t('electronic.exportResolutionTitle')}
            action={
              <span className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
                {dimsReadout}
              </span>
            }
          />
          <SegmentedControl
            options={dpiOptions}
            value={dpiPreset}
            onChange={setDpiPreset}
            ariaLabel={t('electronic.exportResolutionAria')}
            size="sm"
            fullWidth
          />
        </section>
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
