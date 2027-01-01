import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Camera, Download, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  DEFAULT_3D_IMAGE_EXPORT_PRESET,
  IMAGE_EXPORT_RESOLUTION_MATRIX,
  MAX_CUSTOM_EXPORT_DIMENSION,
  MIN_CUSTOM_EXPORT_DIMENSION,
  resolveExportDimensions,
  type ImageExportAspectRatio,
  type ImageExportResolutionTier,
} from '../io';
import { downloadBlobFile } from '../platform';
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
  readonly viewportSize?: { readonly width: number; readonly height: number };
  readonly maxRenderSize: number;
  readonly hasSelection: boolean;
  readonly hasMeasurements: boolean;
  readonly hasHighlights?: boolean;
  readonly onCapture: (options: SnapshotOptions) => Promise<Blob>;
  readonly onClose: () => void;
}

interface SnapshotErrorState {
  readonly message: string | null;
  readonly fallbackKey: 'snapshotModal.errPreview' | 'snapshotModal.errExport';
}

export const PREVIEW_MAX_EDGE = 1280;
export const PREVIEW_DEBOUNCE_MS = 140;

export function clampSnapshotDimensions(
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

function parseDraftPixelEdge(raw: string): number | undefined {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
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
  maxRenderSize,
  hasSelection,
  hasMeasurements,
  hasHighlights = false,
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

  const [aspectRatio, setAspectRatio] = useState<ImageExportAspectRatio>(
    DEFAULT_3D_IMAGE_EXPORT_PRESET.aspectRatio,
  );
  const [resolutionTier, setResolutionTier] = useState<ImageExportResolutionTier>(
    DEFAULT_3D_IMAGE_EXPORT_PRESET.resolutionTier,
  );
  const [customWidthDraft, setCustomWidthDraft] = useState<string>(
    String(IMAGE_EXPORT_RESOLUTION_MATRIX['1:1'].low.width),
  );
  const [customHeightDraft, setCustomHeightDraft] = useState<string>(
    String(IMAGE_EXPORT_RESOLUTION_MATRIX['1:1'].low.height),
  );
  const [background, setBackground] = useState<SnapshotBackground>('transparent');
  const [includeGizmo, setIncludeGizmo] = useState<boolean>(false);
  const [includeSelection, setIncludeSelection] = useState<boolean>(false);
  const [includeMeasurements, setIncludeMeasurements] = useState<boolean>(true);
  const [includeHighlights, setIncludeHighlights] = useState<boolean>(true);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDims, setPreviewDims] = useState<{ width: number; height: number } | null>(null);
  const [previewWasTransparent, setPreviewWasTransparent] = useState<boolean>(true);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<SnapshotErrorState | null>(null);

  const previewUrlRef = useRef<string | null>(null);
  const previewSeqRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const openRef = useRef<boolean>(open);
  const hasInitialPreviewRef = useRef<boolean>(false);
  const onCaptureRef = useRef(onCapture);

  openRef.current = open;
  onCaptureRef.current = onCapture;

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      hasInitialPreviewRef.current = false;
      previewSeqRef.current += 1;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const effectiveResolutionTier: ImageExportResolutionTier =
    aspectRatio === 'custom' ? 'custom' : resolutionTier;

  const targetDims = useMemo(() => {
    const resolved = resolveExportDimensions({
      aspectRatio,
      resolutionTier: effectiveResolutionTier,
      customWidth: parseDraftPixelEdge(customWidthDraft),
      customHeight: parseDraftPixelEdge(customHeightDraft),
      maxEdge: maxRenderSize,
    });
    return {
      width: resolved.width,
      height: resolved.height,
      clamped: resolved.wasClampedToMaxEdge,
    };
  }, [
    aspectRatio,
    customHeightDraft,
    customWidthDraft,
    effectiveResolutionTier,
    maxRenderSize,
  ]);

  const handleAspectRatioChange = (next: ImageExportAspectRatio) => {
    if (next === 'custom' && aspectRatio !== 'custom') {
      setCustomWidthDraft(String(targetDims.width));
      setCustomHeightDraft(String(targetDims.height));
    }
    setAspectRatio(next);
  };

  const handleResolutionTierChange = (next: ImageExportResolutionTier) => {
    if (next === 'custom' && resolutionTier !== 'custom') {
      setCustomWidthDraft(String(targetDims.width));
      setCustomHeightDraft(String(targetDims.height));
    }
    setResolutionTier(next);
  };

  useEffect(() => {
    if (!open) {
      hasInitialPreviewRef.current = false;
      previewSeqRef.current += 1;
      setIsGeneratingPreview(false);
      return;
    }

    const isInitial = !hasInitialPreviewRef.current;
    hasInitialPreviewRef.current = true;

    const previewTarget = clampSnapshotDimensions(
      targetDims.width,
      targetDims.height,
      Math.min(PREVIEW_MAX_EDGE, maxRenderSize),
    );
    const captureOptions: SnapshotOptions = {
      width: previewTarget.width,
      height: previewTarget.height,
      background,
      includeGizmo,
      includeSelection,
      includeMeasurements,
      includeHighlights,
    };

    const runPreview = async () => {
      const seq = ++previewSeqRef.current;
      setErrorState(null);
      setIsGeneratingPreview(true);
      try {
        const blob = await onCaptureRef.current(captureOptions);
        if (unmountedRef.current || !openRef.current || seq !== previewSeqRef.current) {
          return;
        }
        const nextUrl = URL.createObjectURL(blob);
        if (previewUrlRef.current) {
          URL.revokeObjectURL(previewUrlRef.current);
        }
        previewUrlRef.current = nextUrl;
        setPreviewUrl(nextUrl);
        setPreviewDims({ width: previewTarget.width, height: previewTarget.height });
        setPreviewWasTransparent(captureOptions.background === 'transparent');
      } catch (err) {
        if (unmountedRef.current || !openRef.current || seq !== previewSeqRef.current) {
          return;
        }
        setErrorState({
          message: err instanceof Error ? err.message : null,
          fallbackKey: 'snapshotModal.errPreview',
        });
      } finally {
        if (!unmountedRef.current && seq === previewSeqRef.current) {
          setIsGeneratingPreview(false);
        }
      }
    };

    if (isInitial) {
      void runPreview();
      return () => {
        previewSeqRef.current += 1;
      };
    }

    const timerId = window.setTimeout(() => {
      void runPreview();
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
      previewSeqRef.current += 1;
    };
  }, [
    open,
    targetDims.width,
    targetDims.height,
    maxRenderSize,
    background,
    includeGizmo,
    includeSelection,
    includeMeasurements,
    includeHighlights,
  ]);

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
        includeHighlights,
      });
      if (unmountedRef.current) return;
      downloadBlobFile(blob, `${sanitizeFileStem(sourceLabel)}_snapshot.png`);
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
  const showCustomDimensionInputs = aspectRatio === 'custom' || resolutionTier === 'custom';

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t('snapshotModal.title')}
      size="wide"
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
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-stretch">
        {/* Left Column: Compact Export Controls */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* Decoupled Output Aspect Ratio */}
          <section className="space-y-1.5">
            <SectionHeader
              divider={false}
              title={t('imageExport.aspectRatioTitle')}
              action={
                aspectRatio === 'custom' ? (
                  <span
                    data-testid="snapshot-output-dims"
                    className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
                  >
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
              className="[&>button]:px-1.5! sm:[&>button]:px-2!"
            />
          </section>

          {/* Decoupled Resolution Tier */}
          {aspectRatio !== 'custom' && (
            <section className="space-y-1.5">
              <SectionHeader
                divider={false}
                title={t('imageExport.resolutionTitle')}
                action={
                  <span
                    data-testid="snapshot-output-dims"
                    className="font-mono text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
                  >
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
              <SegmentedControl
                options={resolutionTierOptions}
                value={resolutionTier}
                onChange={handleResolutionTierChange}
                ariaLabel={t('imageExport.resolutionAria')}
                size="sm"
                fullWidth
                className="[&>button]:px-1.5! sm:[&>button]:px-2!"
              />
            </section>
          )}

          {/* Custom Pixel Inputs (Width x Height) */}
          {showCustomDimensionInputs && (
            <div data-testid="snapshot-custom-dims" className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="snapshot-custom-width"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]"
                >
                  {t('imageExport.customWidthLabel')}
                </label>
                <input
                  id="snapshot-custom-width"
                  type="number"
                  inputMode="numeric"
                  min={MIN_CUSTOM_EXPORT_DIMENSION}
                  max={MAX_CUSTOM_EXPORT_DIMENSION}
                  step={1}
                  value={customWidthDraft}
                  onChange={(e) => setCustomWidthDraft(e.target.value)}
                  aria-label={t('imageExport.customWidthAria')}
                  data-testid="snapshot-custom-width"
                  className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="snapshot-custom-height"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--color-text-muted)]"
                >
                  {t('imageExport.customHeightLabel')}
                </label>
                <input
                  id="snapshot-custom-height"
                  type="number"
                  inputMode="numeric"
                  min={MIN_CUSTOM_EXPORT_DIMENSION}
                  max={MAX_CUSTOM_EXPORT_DIMENSION}
                  step={1}
                  value={customHeightDraft}
                  onChange={(e) => setCustomHeightDraft(e.target.value)}
                  aria-label={t('imageExport.customHeightAria')}
                  data-testid="snapshot-custom-height"
                  className="h-8 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--color-text)] tabular-nums focus:border-[var(--color-accent)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
              </div>
            </div>
          )}

          {/* Background */}
          <section className="space-y-1.5">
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

          {/* Overlays (2x2 Compact Switch Grid) */}
          <section className="space-y-1.5">
            <SectionHeader divider={false} title={t('snapshotModal.overlays')} />
            <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 border-y border-[var(--color-border)] py-2 sm:grid-cols-2">
              <Switch
                size="sm"
                label={t('snapshotModal.includeGizmo')}
                checked={includeGizmo}
                onChange={setIncludeGizmo}
                className="gap-2!"
              />
              <Switch
                size="sm"
                label={
                  hasSelection
                    ? t('snapshotModal.includeSelection')
                    : t('snapshotModal.includeSelectionNone')
                }
                checked={includeSelection}
                onChange={setIncludeSelection}
                className="gap-2!"
              />
              <Switch
                size="sm"
                label={
                  hasMeasurements
                    ? t('snapshotModal.includeMeasurements')
                    : t('snapshotModal.includeMeasurementsNone')
                }
                checked={includeMeasurements}
                onChange={setIncludeMeasurements}
                className="gap-2!"
              />
              <Switch
                size="sm"
                label={
                  hasHighlights
                    ? t('snapshotModal.includeHighlights')
                    : t('snapshotModal.includeHighlightsNone')
                }
                checked={includeHighlights}
                onChange={setIncludeHighlights}
                className="gap-2!"
              />
            </div>
          </section>

          {/* Error Notice */}
          {displayedError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger-subtle)] px-3 py-2 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{displayedError}</span>
            </div>
          )}
        </div>

        {/* Right Column: Live Preview (<= 1280px) */}
        <section className="flex min-h-0 flex-col gap-2">
          <SectionHeader
            divider={false}
            title={t('snapshotModal.previewTitle')}
            action={
              isGeneratingPreview ? (
                <span
                  data-testid="snapshot-preview-loading"
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)]"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  <span>{t('snapshotModal.updatingPreview')}</span>
                </span>
              ) : previewDims ? (
                <span
                  data-testid="snapshot-preview-size"
                  className="text-[length:var(--text-sm)] leading-[1.4] text-[var(--color-text-muted)] tabular-nums"
                >
                  {t('snapshotModal.previewSize', {
                    width: previewDims.width,
                    height: previewDims.height,
                  })}
                </span>
              ) : null
            }
          />

          <div
            className={`flex min-h-[220px] flex-1 items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] p-3 ${
              previewWasTransparent && previewUrl
                ? 'bg-[repeating-conic-gradient(var(--color-border)_0%_25%,var(--color-surface)_0%_50%)] bg-[length:16px_16px]'
                : 'bg-[var(--color-surface-subtle)]'
            }`}
          >
            {previewUrl ? (
              <img
                data-testid="snapshot-preview-img"
                src={previewUrl}
                alt={t('snapshotModal.previewImgAlt')}
                className={`max-h-[min(46dvh,420px)] w-auto max-w-full rounded object-contain shadow-sm transition-[opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
                  isGeneratingPreview ? 'opacity-60' : 'opacity-100'
                }`}
              />
            ) : (
              <div className="max-w-sm space-y-1.5 text-center text-[var(--color-text-muted)]">
                {isGeneratingPreview ? (
                  <>
                    <Loader2 className="mx-auto h-5 w-5 animate-spin opacity-80" aria-hidden="true" />
                    <p className="text-[length:var(--text-sm)] leading-[1.4]">
                      {t('snapshotModal.updatingPreview')}
                    </p>
                  </>
                ) : (
                  <Camera className="mx-auto h-6 w-6 opacity-60" aria-hidden="true" />
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </ModalShell>
  );
}
