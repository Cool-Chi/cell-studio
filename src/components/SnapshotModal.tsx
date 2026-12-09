import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Camera, Download, Eye, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n';
import type { SnapshotBackground, SnapshotOptions } from '../renderer';
import {
  Button,
  ModalShell,
  SectionHeader,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from './ui';

export interface SnapshotModalProps {
  readonly open?: boolean;
  readonly sourceLabel: string;
  readonly viewportSize: { readonly width: number; readonly height: number };
  readonly maxRenderSize: number;
  readonly hasSelection: boolean;
  readonly hasMeasurements: boolean;
  readonly onCapture: (options: SnapshotOptions) => Promise<Blob>;
  readonly onClose: () => void;
}

type ResolutionPresetId = 'viewport' | 'fhd' | '2k' | '4k' | 'square';

interface ResolutionPreset {
  readonly id: ResolutionPresetId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

interface SnapshotErrorState {
  readonly message: string | null;
  readonly fallbackKey: 'snapshotModal.errPreview' | 'snapshotModal.errExport';
}

const PREVIEW_MAX_EDGE = 1280;

function clampDimensions(
  width: number,
  height: number,
  maxSize: number,
): { readonly width: number; readonly height: number; readonly clamped: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSize) {
    return { width: safeW, height: safeH, clamped: false };
  }
  const scale = maxSize / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    clamped: true,
  };
}

function sanitizeFileStem(label: string): string {
  const stem = label
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return stem || 'cellstudio';
}

export function SnapshotModal({
  open = true,
  sourceLabel,
  viewportSize,
  maxRenderSize,
  hasSelection,
  hasMeasurements,
  onCapture,
  onClose,
}: SnapshotModalProps) {
  const { t } = useI18n();

  const backgroundOptions = useMemo<readonly SegmentedControlOption<SnapshotBackground>[]>(
    () => [
      { value: 'transparent', label: t('snapshotModal.bgTransparent') },
      { value: 'white', label: t('snapshotModal.bgWhite') },
      { value: 'current', label: t('snapshotModal.bgCurrent') },
    ],
    [t],
  );

  const presets = useMemo<readonly ResolutionPreset[]>(
    () => [
      {
        id: 'viewport',
        label: t('snapshotModal.presetViewport'),
        width: Math.max(1, Math.round(viewportSize.width)),
        height: Math.max(1, Math.round(viewportSize.height)),
      },
      { id: 'fhd', label: t('snapshotModal.presetFhd'), width: 1920, height: 1080 },
      { id: '2k', label: t('snapshotModal.preset2k'), width: 2560, height: 1440 },
      { id: '4k', label: t('snapshotModal.preset4k'), width: 3840, height: 2160 },
      { id: 'square', label: t('snapshotModal.presetSquare'), width: 2048, height: 2048 },
    ],
    [viewportSize.width, viewportSize.height, t],
  );

  const [presetId, setPresetId] = useState<ResolutionPresetId>('2k');
  const [background, setBackground] = useState<SnapshotBackground>('transparent');
  const [includeGizmo, setIncludeGizmo] = useState<boolean>(true);
  const [includeSelection, setIncludeSelection] = useState<boolean>(false);
  const [includeMeasurements, setIncludeMeasurements] = useState<boolean>(true);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewParamKey, setPreviewParamKey] = useState<string | null>(null);
  const [previewDims, setPreviewDims] = useState<{ width: number; height: number } | null>(null);
  const [previewWasTransparent, setPreviewWasTransparent] = useState<boolean>(true);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<SnapshotErrorState | null>(null);

  const previewUrlRef = useRef<string | null>(null);
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const fallbackPreset: ResolutionPreset = {
    id: '2k',
    label: '2K (16:9)',
    width: 2560,
    height: 1440,
  };
  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0] ?? fallbackPreset;
  const targetDims = clampDimensions(activePreset.width, activePreset.height, maxRenderSize);

  const currentParamKey = `${targetDims.width}x${targetDims.height}|${background}|${includeGizmo}|${includeSelection}|${includeMeasurements}`;
  const isPreviewOutdated = previewUrl !== null && previewParamKey !== currentParamKey;

  const handleGeneratePreview = async () => {
    setErrorState(null);
    setIsGeneratingPreview(true);
    try {
      const previewTarget = clampDimensions(
        targetDims.width,
        targetDims.height,
        Math.min(PREVIEW_MAX_EDGE, maxRenderSize),
      );
      const blob = await onCapture({
        width: previewTarget.width,
        height: previewTarget.height,
        background,
        includeGizmo,
        includeSelection,
        includeMeasurements,
      });
      if (unmountedRef.current) return;
      const nextUrl = URL.createObjectURL(blob);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      previewUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
      setPreviewParamKey(currentParamKey);
      setPreviewDims({ width: previewTarget.width, height: previewTarget.height });
      setPreviewWasTransparent(background === 'transparent');
    } catch (err) {
      if (unmountedRef.current) return;
      setErrorState({
        message: err instanceof Error ? err.message : null,
        fallbackKey: 'snapshotModal.errPreview',
      });
    } finally {
      if (!unmountedRef.current) {
        setIsGeneratingPreview(false);
      }
    }
  };

  const handleDownloadPng = async () => {
    setErrorState(null);
    setIsExporting(true);
    try {
      const blob = await onCapture({
        width: targetDims.width,
        height: targetDims.height,
        background,
        includeGizmo,
        includeSelection,
        includeMeasurements,
      });
      if (unmountedRef.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${sanitizeFileStem(sourceLabel)}_snapshot.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (unmountedRef.current) return;
      setErrorState({
        message: err instanceof Error ? err.message : null,
        fallbackKey: 'snapshotModal.errExport',
      });
    } finally {
      if (!unmountedRef.current) {
        setIsExporting(false);
      }
    }
  };

  const outputFilename = `${sanitizeFileStem(sourceLabel)}_snapshot.png`;
  const displayedError = errorState ? (errorState.message ?? t(errorState.fallbackKey)) : null;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('snapshotModal.title')}
      size="lg"
      closeLabel={t('snapshotModal.closeLabel')}
      footerLeading={
        <span className="block truncate tabular-nums" title={outputFilename}>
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
          disabled={isExporting || isGeneratingPreview}
          onClick={() => void handleDownloadPng()}
        >
          {isExporting ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {isExporting ? t('snapshotModal.rendering') : t('snapshotModal.downloadPng')}
          </span>
        </Button>
      }
      bodyClassName="space-y-5"
    >
      {/* Resolution Preset */}
      <section className="space-y-2.5">
        <SectionHeader
          divider={false}
          title={t('snapshotModal.resolution')}
          action={
            <span className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums">
              {targetDims.clamped
                ? t('snapshotModal.outputDimsClamped', {
                    width: targetDims.width,
                    height: targetDims.height,
                    max: maxRenderSize,
                  })
                : t('snapshotModal.outputDims', {
                    width: targetDims.width,
                    height: targetDims.height,
                  })}
            </span>
          }
        />
        <label className="block space-y-1">
          <span className="sr-only">{t('snapshotModal.presetAria')}</span>
          <select
            aria-label={t('snapshotModal.presetAria')}
            value={presetId}
            onChange={(e) => setPresetId(e.target.value as ResolutionPresetId)}
            className="h-9 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 text-[length:var(--text-body)] leading-[1.5] text-[var(--color-text)] tabular-nums transition-[border-color,box-shadow] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
          >
            {presets.map((preset) => {
              const clamped = clampDimensions(preset.width, preset.height, maxRenderSize);
              return (
                <option key={preset.id} value={preset.id}>
                  {t('snapshotModal.presetOption', {
                    label: preset.label,
                    width: clamped.width,
                    height: clamped.height,
                  })}
                </option>
              );
            })}
          </select>
        </label>
      </section>

      {/* Background & Overlays */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-[1.18fr_1fr]">
        <section className="space-y-2.5">
          <SectionHeader divider={false} title={t('snapshotModal.background')} />
          <SegmentedControl
            options={backgroundOptions}
            value={background}
            onChange={setBackground}
            ariaLabel={t('snapshotModal.backgroundAria')}
            size="sm"
            fullWidth
            className="[&>button]:px-2! [&>button:nth-child(1)]:flex-[1.15] [&>button:nth-child(2)]:flex-[0.75] [&>button:nth-child(3)]:flex-[1.25]"
          />
        </section>

        <section className="space-y-2">
          <SectionHeader divider={false} title={t('snapshotModal.overlays')} />
          <div className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            <div className="py-1.5">
              <Switch
                size="sm"
                label={t('snapshotModal.includeGizmo')}
                checked={includeGizmo}
                onChange={setIncludeGizmo}
              />
            </div>
            <div className="py-1.5">
              <Switch
                size="sm"
                label={
                  hasSelection
                    ? t('snapshotModal.includeSelection')
                    : t('snapshotModal.includeSelectionNone')
                }
                checked={includeSelection}
                onChange={setIncludeSelection}
              />
            </div>
            <div className="py-1.5">
              <Switch
                size="sm"
                label={
                  hasMeasurements
                    ? t('snapshotModal.includeMeasurements')
                    : t('snapshotModal.includeMeasurementsNone')
                }
                checked={includeMeasurements}
                onChange={setIncludeMeasurements}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Error Notice */}
      {displayedError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{displayedError}</span>
        </div>
      )}

      {/* Lightweight Preview (<= 1280px) */}
      <section className="space-y-2.5">
        <SectionHeader
          title={t('snapshotModal.previewTitle')}
          action={
            <Button
              variant="secondary"
              size="sm"
              disabled={isGeneratingPreview || isExporting}
              onClick={() => void handleGeneratePreview()}
            >
              {isGeneratingPreview ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {previewUrl
                  ? t('snapshotModal.refreshPreview')
                  : t('snapshotModal.generatePreview')}
              </span>
            </Button>
          }
        />

        {(previewDims || isPreviewOutdated) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-sm)] leading-[1.4]">
            {previewDims ? (
              <span className="text-[var(--color-text-muted)] tabular-nums">
                {t('snapshotModal.previewSize', {
                  width: previewDims.width,
                  height: previewDims.height,
                })}
              </span>
            ) : (
              <span />
            )}
            {isPreviewOutdated && (
              <span
                data-testid="preview-outdated-badge"
                className="font-semibold text-[var(--color-warning)]"
              >
                {t('snapshotModal.previewOutdated')}
              </span>
            )}
          </div>
        )}

        <div
          className={`flex min-h-[210px] items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] p-3 ${
            previewWasTransparent && previewUrl
              ? 'bg-[repeating-conic-gradient(var(--color-border)_0%_25%,var(--color-surface)_0%_50%)] bg-[length:16px_16px]'
              : 'bg-[var(--color-surface-subtle)]'
          }`}
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={t('snapshotModal.previewImgAlt')}
              className="max-h-64 w-auto max-w-full rounded object-contain shadow-sm"
            />
          ) : (
            <div className="max-w-sm space-y-1.5 text-center text-[var(--color-text-muted)]">
              <Camera className="mx-auto h-6 w-6 opacity-60" aria-hidden="true" />
              <p className="text-[length:var(--text-body)] font-medium leading-[1.5] text-[var(--color-text)]">
                {t('snapshotModal.noPreviewTitle')}
              </p>
              <p className="text-[length:var(--text-sm)] leading-[1.4]">
                {t('snapshotModal.noPreviewDesc')}
              </p>
            </div>
          )}
        </div>
      </section>
    </ModalShell>
  );
}
