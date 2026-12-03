import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Camera, Download, Eye, Loader2, X } from 'lucide-react';
import type { SnapshotBackground, SnapshotOptions } from '../renderer';

export interface SnapshotModalProps {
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
  sourceLabel,
  viewportSize,
  maxRenderSize,
  hasSelection,
  hasMeasurements,
  onCapture,
  onClose,
}: SnapshotModalProps) {
  const presets = useMemo<readonly ResolutionPreset[]>(
    () => [
      {
        id: 'viewport',
        label: 'Current Viewport',
        width: Math.max(1, Math.round(viewportSize.width)),
        height: Math.max(1, Math.round(viewportSize.height)),
      },
      { id: 'fhd', label: 'Full HD', width: 1920, height: 1080 },
      { id: '2k', label: '2K QHD', width: 2560, height: 1440 },
      { id: '4k', label: '4K UHD', width: 3840, height: 2160 },
      { id: 'square', label: 'Square', width: 2048, height: 2048 },
    ],
    [viewportSize.width, viewportSize.height],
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
  const [error, setError] = useState<string | null>(null);

  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0]!;
  const targetDims = clampDimensions(activePreset.width, activePreset.height, maxRenderSize);

  const currentParamKey = `${targetDims.width}x${targetDims.height}|${background}|${includeGizmo}|${includeSelection}|${includeMeasurements}`;
  const isPreviewOutdated = previewUrl !== null && previewParamKey !== currentParamKey;

  const handleGeneratePreview = async () => {
    setError(null);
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
      setError(err instanceof Error ? err.message : 'Failed to generate snapshot preview.');
    } finally {
      setIsGeneratingPreview(false);
    }
  };

  const handleDownloadPng = async () => {
    setError(null);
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
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${sanitizeFileStem(sourceLabel)}_snapshot.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export PNG snapshot.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="snapshot-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-sky-500" aria-hidden="true" />
            <h2 id="snapshot-modal-title" className="text-sm font-semibold">
              Export Publication Snapshot (PNG)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close snapshot export dialog"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Resolution Presets */}
          <section className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h3 className="font-semibold text-slate-700 dark:text-slate-300">Resolution</h3>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Output: {targetDims.width} × {targetDims.height} px
                {targetDims.clamped ? ` (GPU max ${maxRenderSize}px)` : ''}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
              {presets.map((preset) => {
                const clamped = clampDimensions(preset.width, preset.height, maxRenderSize);
                const active = preset.id === presetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPresetId(preset.id)}
                    className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-sky-500 bg-sky-50 text-sky-950 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-100'
                        : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="text-[11px] font-semibold">{preset.label}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                      {clamped.width}×{clamped.height}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Background & Overlays */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <section className="space-y-2">
              <h3 className="font-semibold text-slate-700 dark:text-slate-300">Background</h3>
              <div
                role="radiogroup"
                aria-label="Snapshot background"
                className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
              >
                {(
                  [
                    { value: 'transparent', label: 'Transparent' },
                    { value: 'white', label: 'White' },
                    { value: 'current', label: 'Match Canvas' },
                  ] as const
                ).map((opt) => {
                  const active = background === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setBackground(opt.value)}
                      className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-semibold text-slate-700 dark:text-slate-300">Overlays</h3>
              <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5">
                <span className="text-slate-700 dark:text-slate-300">Include Axis Gizmo</span>
                <input
                  type="checkbox"
                  checked={includeGizmo}
                  onChange={(e) => setIncludeGizmo(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5">
                <span className="text-slate-700 dark:text-slate-300">
                  Include Selection Rings{hasSelection ? '' : ' (none active)'}
                </span>
                <input
                  type="checkbox"
                  checked={includeSelection}
                  onChange={(e) => setIncludeSelection(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5">
                <span className="text-slate-700 dark:text-slate-300">
                  Include Measurements{hasMeasurements ? '' : ' (none active)'}
                </span>
                <input
                  type="checkbox"
                  checked={includeMeasurements}
                  onChange={(e) => setIncludeMeasurements(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </section>
          </div>

          {/* Error Notice */}
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-[11px] text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Lightweight Preview Box */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-slate-700 dark:text-slate-300">
                  Preview (≤ 1280px)
                </h3>
                {previewDims && (
                  <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                    {previewDims.width}×{previewDims.height}
                  </span>
                )}
                {isPreviewOutdated && (
                  <span
                    data-testid="preview-outdated-badge"
                    className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                  >
                    Preview outdated
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={isGeneratingPreview || isExporting}
                onClick={() => void handleGeneratePreview()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {isGeneratingPreview ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
                )}
                <span>{previewUrl ? 'Refresh Preview' : 'Generate Preview'}</span>
              </button>
            </div>

            <div
              className={`flex min-h-[210px] items-center justify-center overflow-hidden rounded-lg border border-slate-200 p-2 dark:border-slate-800 ${
                previewWasTransparent && previewUrl
                  ? 'bg-[repeating-conic-gradient(#cbd5e1_0%_25%,#f8fafc_0%_50%)] bg-[length:16px_16px] dark:bg-[repeating-conic-gradient(#334155_0%_25%,#1e293b_0%_50%)]'
                  : 'bg-slate-100 dark:bg-slate-950'
              }`}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Rendered crystal structure snapshot preview"
                  className="max-h-64 w-auto max-w-full rounded object-contain shadow-sm"
                />
              ) : (
                <div className="space-y-1 text-center text-slate-500 dark:text-slate-400">
                  <Camera className="mx-auto h-6 w-6 opacity-50" aria-hidden="true" />
                  <p className="text-xs font-medium">No preview rendered yet</p>
                  <p className="text-[11px]">
                    Click <strong>Generate Preview</strong> to inspect framing and transparency, or
                    download directly at full resolution.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {sanitizeFileStem(sourceLabel)}_snapshot.png
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Close
            </button>
            <button
              type="button"
              disabled={isExporting || isGeneratingPreview}
              onClick={() => void handleDownloadPng()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isExporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isExporting ? 'Rendering...' : 'Download PNG'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
