/**
 * Shared headless aspect-ratio and resolution tier preset matrix for both
 * 3D Crystal Snapshot export and Electronic Structure SVG/PNG publication export.
 *
 * Pure TypeScript: zero React, DOM, Three.js, Node, or WASM dependencies.
 */

export type ImageExportAspectRatio = '1:1' | '4:3' | '16:9' | '3:2' | 'custom';
export type ImageExportStandardAspectRatio = Exclude<ImageExportAspectRatio, 'custom'>;

export type ImageExportResolutionTier = 'low' | 'medium' | 'high' | 'custom';
export type ImageExportStandardResolutionTier = Exclude<ImageExportResolutionTier, 'custom'>;

export type ImageExportFormat = 'png' | 'svg';

export interface ImageExportDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ImageExportPresetConfig {
  readonly aspectRatio: ImageExportAspectRatio;
  readonly resolutionTier: ImageExportResolutionTier;
  readonly format: ImageExportFormat;
}

export interface ResolveExportDimensionsParams {
  readonly aspectRatio: ImageExportAspectRatio;
  readonly resolutionTier: ImageExportResolutionTier;
  readonly customWidth?: number;
  readonly customHeight?: number;
  /** Optional upper bound on the longest edge (e.g. WebGL maxRenderSize). */
  readonly maxEdge?: number;
}

export interface ResolvedExportDimensions extends ImageExportDimensions {
  readonly wasClampedToMaxEdge: boolean;
}

export const MIN_CUSTOM_EXPORT_DIMENSION = 64;
export const MAX_CUSTOM_EXPORT_DIMENSION = 16384;

export const IMAGE_EXPORT_ASPECT_RATIOS: readonly ImageExportAspectRatio[] = [
  '1:1',
  '4:3',
  '16:9',
  '3:2',
  'custom',
];

export const IMAGE_EXPORT_RESOLUTION_TIERS: readonly ImageExportResolutionTier[] = [
  'low',
  'medium',
  'high',
  'custom',
];

export const IMAGE_EXPORT_RESOLUTION_MATRIX: Readonly<
  Record<
    ImageExportStandardAspectRatio,
    Readonly<Record<ImageExportStandardResolutionTier, ImageExportDimensions>>
  >
> = {
  '1:1': {
    low: { width: 800, height: 800 },
    medium: { width: 1600, height: 1600 },
    high: { width: 3200, height: 3200 },
  },
  '16:9': {
    low: { width: 960, height: 540 },
    medium: { width: 1920, height: 1080 },
    high: { width: 3840, height: 2160 },
  },
  '4:3': {
    low: { width: 800, height: 600 },
    medium: { width: 1600, height: 1200 },
    high: { width: 3200, height: 2400 },
  },
  '3:2': {
    low: { width: 900, height: 600 },
    medium: { width: 1800, height: 1200 },
    high: { width: 3600, height: 2400 },
  },
};

export const DEFAULT_3D_IMAGE_EXPORT_PRESET: ImageExportPresetConfig = {
  aspectRatio: '1:1',
  resolutionTier: 'low',
  format: 'png',
};

export const DEFAULT_ELECTRONIC_IMAGE_EXPORT_PRESET: ImageExportPresetConfig = {
  aspectRatio: '16:9',
  resolutionTier: 'low',
  format: 'png',
};

function sanitizeCustomExportEdge(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return fallback;
  }
  const rounded = Math.round(raw);
  if (rounded < MIN_CUSTOM_EXPORT_DIMENSION) return MIN_CUSTOM_EXPORT_DIMENSION;
  if (rounded > MAX_CUSTOM_EXPORT_DIMENSION) return MAX_CUSTOM_EXPORT_DIMENSION;
  return rounded;
}

/**
 * Resolve final integer export pixel dimensions from decoupled aspect ratio and
 * resolution tier presets, with safe custom pixel clamping and optional proportional
 * downscaling to respect GPU/WebGL `maxEdge` ceilings.
 */
export function resolveExportDimensions(
  params: ResolveExportDimensionsParams,
): ResolvedExportDimensions {
  let width: number;
  let height: number;

  if (params.aspectRatio !== 'custom' && params.resolutionTier !== 'custom') {
    const preset =
      IMAGE_EXPORT_RESOLUTION_MATRIX[params.aspectRatio][params.resolutionTier];
    width = preset.width;
    height = preset.height;
  } else {
    const fallback =
      params.aspectRatio !== 'custom'
        ? IMAGE_EXPORT_RESOLUTION_MATRIX[params.aspectRatio].low
        : IMAGE_EXPORT_RESOLUTION_MATRIX['1:1'].low;
    width = sanitizeCustomExportEdge(params.customWidth, fallback.width);
    height = sanitizeCustomExportEdge(params.customHeight, fallback.height);
  }

  let wasClampedToMaxEdge = false;
  if (
    typeof params.maxEdge === 'number' &&
    Number.isFinite(params.maxEdge) &&
    params.maxEdge >= 1
  ) {
    const limit = Math.floor(params.maxEdge);
    const longest = Math.max(width, height);
    if (longest > limit) {
      const scale = limit / longest;
      width = Math.max(1, Math.min(limit, Math.round(width * scale)));
      height = Math.max(1, Math.min(limit, Math.round(height * scale)));
      wasClampedToMaxEdge = true;
    }
  }

  return {
    width,
    height,
    wasClampedToMaxEdge,
  };
}
