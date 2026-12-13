import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Camera, Download, Loader2 } from 'lucide-react';
import { useI18n } from '../i18n';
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
  readonly viewportSize: { readonly width: number; readonly height: number };
  readonly maxRenderSize: number;
  readonly hasSelection: boolean;
  readonly hasMeasurements: boolean;
  readonly onCapture: (options: SnapshotOptions) => Promise<Blob>;
  readonly onClose: () => void;
}

export type ResolutionPresetId =
  | 'viewport'
  | 'fhd'
  | '2k'
  | '4k'
  | 'square1k'
  | 'square';

export interface ResolutionPreset {
  readonly id: ResolutionPresetId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

interface SnapshotErrorState {
  readonly message: string | null;
  readonly fallbackKey: 'snapshotModal.errPreview' | 'snapshotModal.errExport';
}

export const PREVIEW_MAX_EDGE = 1280;
export const PREVIEW_DEBOUNCE_MS = 140;

export function buildSnapshotPresets(
  viewportSize: { readonly width: number; readonly height: number },
  labels: {
    readonly viewport: string;
    readonly fhd: string;
    readonly qhd2k: string;
    readonly uhd4k: string;
    readonly square1k: string;
    readonly square: string;
  },
): readonly ResolutionPreset[] {
  return [
    {
      id: 'viewport',
      label: labels.viewport,
      width: Math.max(1, Math.round(viewportSize.width)),
      height: Math.max(1, Math.round(viewportSize.height)),
    },
    { id: 'fhd', label: labels.fhd, width: 1920, height: 1080 },
    { id: '2k', label: labels.qhd2k, width: 2560, height: 1440 },
    { id: '4k', label: labels.uhd4k, width: 3840, height: 2160 },
    { id: 'square1k', label: labels.square1k, width: 1024, height: 1024 },
    { id: 'square', label: labels.square, width: 2048, height: 2048 },
  ];
}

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
    () =>
      buildSnapshotPresets(viewportSize, {
        viewport: t('snapshotModal.presetViewport'),
        fhd: t('snapshotModal.presetFhd'),
        qhd2k: t('snapshotModal.preset2k'),
        uhd4k: t('snapshotModal.preset4k'),
        square1k: t('snapshotModal.presetSquare1k'),
        square: t('snapshotModal.presetSquare'),
      }),
    [viewportSize.width, viewportSize.height, t],
  );

  const [presetId, setPresetId] = useState<ResolutionPresetId>('2k');
  const [background, setBackground] = useState<SnapshotBackground>('transparent');
  const [includeGizmo, setIncludeGizmo] = useState<boolean>(true);
  const [includeSelection, setIncludeSelection] = useState<boolean>(false);
  const [includeMeasurements, setIncludeMeasurements] = useState<boolean>(true);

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

  const fallbackPreset: ResolutionPreset = {
    id: '2k',
    label: '2K (16:9)',
    width: 2560,
    height: 1440,
  };
  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0] ?? fallbackPreset;
  const targetDims = clampSnapshotDimensions(activePreset.width, activePreset.height, maxRenderSize);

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
              const clamped = clampSnapshotDimensions(preset.width, preset.height, maxRenderSize);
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

      {/* Live Preview (<= 1280px) */}
      <section className="space-y-2.5">
        <SectionHeader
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
          className={`flex min-h-[210px] items-center justify-center overflow-hidden rounded-lg border border-[var(--color-border)] p-3 ${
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
              className={`max-h-64 w-auto max-w-full rounded object-contain shadow-sm transition-[opacity] [transition-duration:var(--duration-ui)] [transition-timing-function:var(--ease-instrument)] ${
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
    </ModalShell>
  );
}
