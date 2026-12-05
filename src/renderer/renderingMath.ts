/**
 * Pure, headless-testable rendering math and visual token helpers for CrystalViewport.
 *
 * Covers:
 * - Screen-space compensated outline expansion (Perspective & Orthographic + high-res snapshot scaling)
 * - Dynamic depth-cueing Fog bounds & snapshot fog isolation rules
 * - Dual-theme high-contrast outline color tokens
 * - Procedural 4-step toon gradient ramp data
 * - Selection vs measurement outline deduplication (measurement takes priority)
 */
import type { RenderAtomInstance, ShadingStyle, ThemeMode } from '../viewer';

export const DARK_VIEWPORT_BG = 0x0b0d10;
export const LIGHT_VIEWPORT_BG = 0xf5f7fa;
export const WHITE_SNAPSHOT_BG = 0xffffff;

/** Dual-theme unit cell wireframe colors and opacities calibrated for VESTA-grade clarity. */
export const DARK_CELL_EDGE_COLOR = 0x94a3b8;
export const DARK_CELL_EDGE_OPACITY = 0.9;
export const LIGHT_CELL_EDGE_COLOR = 0x111318;
export const LIGHT_CELL_EDGE_OPACITY = 1.0;

/**
 * Near-coaxial camera-local headlamp vector (~6.9 deg upper-left of camera view axis)
 * matching desktop VESTA's centered radial highlight and symmetrical rim vignetting.
 */
export const VESTA_KEY_LIGHT_LOCAL_DIR: readonly [number, number, number] = [-0.08, 0.09, 1.0];

/**
 * Oblique studio key light vector (~22.4 deg upper-left) retained for PBR and toon styles
 * so glossy, matte, and cel-shaded surfaces keep strong directional relief.
 */
export const STUDIO_KEY_LIGHT_LOCAL_DIR: readonly [number, number, number] = [-0.26, 0.32, 1.0];

export const OUTLINE_TARGET_PX = {
  silhouetteAtom: 1.75,
  silhouetteBond: 1.5,
  selection: 2.75,
  measurement: 2.85,
} as const;

export const OUTLINE_MAX_RATIO = {
  silhouetteAtom: 0.28,
  silhouetteBond: 0.52,
  selection: 0.45,
  measurement: 0.48,
} as const;

export const OUTLINE_MIN_DELTA = {
  silhouetteAtom: 0.015,
  silhouetteBond: 0.01,
  selection: 0.03,
  measurement: 0.035,
} as const;

/** Four discrete luminance steps for procedural MeshToonMaterial gradientMap. */
export const TOON_GRADIENT_LEVELS: readonly [number, number, number, number] = [
  72, 140, 206, 255,
];

export interface OutlineThemeColors {
  readonly silhouette: number;
  readonly selection: number;
  readonly measurement: number;
  readonly fog: number;
}

export interface OutlineProjectionParams {
  readonly mode: 'perspective' | 'orthographic';
  readonly viewportHeightPx: number;
  readonly resolutionScale?: number;
  readonly zoom: number;
  readonly orthoFrustumHeight?: number;
  readonly perspFovDeg?: number;
  readonly perspViewDepth?: number;
}

export interface DepthCueingFogRange {
  readonly near: number;
  readonly far: number;
}

export interface HighlightAtomPartition {
  readonly selectedOnly: readonly RenderAtomInstance[];
  readonly measured: readonly RenderAtomInstance[];
}

export type SnapshotFogBackground = 'transparent' | 'white' | 'current';

export interface UnitCellEdgeStyle {
  readonly color: number;
  readonly opacity: number;
}

export type ShadingToneMappingMode = 'none' | 'neutral';

export interface ShadingOpticalProfile {
  readonly toneMapping: ShadingToneMappingMode;
  readonly exposure: number;
  readonly usesEnvironmentIbl: boolean;
  readonly keyLightLocalDir: readonly [number, number, number];
  readonly keyColor: number;
  readonly keyIntensity: number;
  readonly ambientIntensity: number;
  readonly hemiSkyColor: number;
  readonly hemiGroundColor: number;
  readonly hemiIntensity: number;
  readonly fillColor: number;
  readonly fillIntensity: number;
  readonly rimColor: number;
  readonly rimIntensity: number;
}

/**
 * Returns crisp dual-theme unit cell wireframe color and opacity tokens.
 */
export function getUnitCellEdgeStyle(theme: ThemeMode): UnitCellEdgeStyle {
  if (theme === 'light') {
    return {
      color: LIGHT_CELL_EDGE_COLOR,
      opacity: LIGHT_CELL_EDGE_OPACITY,
    };
  }
  return {
    color: DARK_CELL_EDGE_COLOR,
    opacity: DARK_CELL_EDGE_OPACITY,
  };
}

/**
 * Returns style-calibrated tone mapping, headlamp direction, and analytical lighting intensities.
 * - `standard` (VESTA Blinn-Phong) uses a near-coaxial headlamp (~6.9 deg) with NoToneMapping
 *   and zero IBL washout so spheres show centered broad highlights, luminous midtones, and
 *   symmetrical radial rim darkening.
 * - `toon` uses NoToneMapping with an oblique studio key for sharp 4-step cel bands.
 * - `glossy` and `matte` use NeutralToneMapping with RoomEnvironment IBL plus analytical fallback.
 */
export function getShadingOpticalProfile(
  style: ShadingStyle,
  hasEnvironment: boolean,
): ShadingOpticalProfile {
  if (style === 'standard') {
    return {
      toneMapping: 'none',
      exposure: 1.0,
      usesEnvironmentIbl: false,
      keyLightLocalDir: VESTA_KEY_LIGHT_LOCAL_DIR,
      keyColor: 0xffffff,
      keyIntensity: 2.75,
      ambientIntensity: 0.46,
      hemiSkyColor: 0xf8fafc,
      hemiGroundColor: 0x0f172a,
      hemiIntensity: 0.18,
      fillColor: 0xe2e8f0,
      fillIntensity: 0.08,
      rimColor: 0xffffff,
      rimIntensity: 0.0,
    };
  }

  if (style === 'toon') {
    return {
      toneMapping: 'none',
      exposure: 1.0,
      usesEnvironmentIbl: false,
      keyLightLocalDir: STUDIO_KEY_LIGHT_LOCAL_DIR,
      keyColor: 0xffffff,
      keyIntensity: 2.45,
      ambientIntensity: 0.3,
      hemiSkyColor: 0xf8fafc,
      hemiGroundColor: 0x1e293b,
      hemiIntensity: 0.12,
      fillColor: 0xe2e8f0,
      fillIntensity: 0.06,
      rimColor: 0xffffff,
      rimIntensity: 0.0,
    };
  }

  if (style === 'matte') {
    if (hasEnvironment) {
      return {
        toneMapping: 'neutral',
        exposure: 1.02,
        usesEnvironmentIbl: true,
        keyLightLocalDir: STUDIO_KEY_LIGHT_LOCAL_DIR,
        keyColor: 0xfffdf9,
        keyIntensity: 1.35,
        ambientIntensity: 0.38,
        hemiSkyColor: 0xf4f7fb,
        hemiGroundColor: 0x263244,
        hemiIntensity: 0.62,
        fillColor: 0xe2ecfb,
        fillIntensity: 0.42,
        rimColor: 0xe2e8f0,
        rimIntensity: 0.18,
      };
    }
    return {
      toneMapping: 'neutral',
      exposure: 1.02,
      usesEnvironmentIbl: true,
      keyLightLocalDir: STUDIO_KEY_LIGHT_LOCAL_DIR,
      keyColor: 0xfffdf9,
      keyIntensity: 1.65,
      ambientIntensity: 0.56,
      hemiSkyColor: 0xf4f7fb,
      hemiGroundColor: 0x263244,
      hemiIntensity: 0.95,
      fillColor: 0xe2ecfb,
      fillIntensity: 0.68,
      rimColor: 0xe2e8f0,
      rimIntensity: 0.32,
    };
  }

  // glossy: high-clearcoat PBR ceramic with RoomEnvironment reflections & analytical fallback
  if (hasEnvironment) {
    return {
      toneMapping: 'neutral',
      exposure: 1.06,
      usesEnvironmentIbl: true,
      keyLightLocalDir: STUDIO_KEY_LIGHT_LOCAL_DIR,
      keyColor: 0xffffff,
      keyIntensity: 1.45,
      ambientIntensity: 0.22,
      hemiSkyColor: 0xf0f6ff,
      hemiGroundColor: 0x1e293b,
      hemiIntensity: 0.42,
      fillColor: 0xdbeafe,
      fillIntensity: 0.38,
      rimColor: 0xe2e8f0,
      rimIntensity: 0.42,
    };
  }
  return {
    toneMapping: 'neutral',
    exposure: 1.06,
    usesEnvironmentIbl: true,
    keyLightLocalDir: STUDIO_KEY_LIGHT_LOCAL_DIR,
    keyColor: 0xffffff,
    keyIntensity: 1.95,
    ambientIntensity: 0.42,
    hemiSkyColor: 0xf0f6ff,
    hemiGroundColor: 0x1e293b,
    hemiIntensity: 0.95,
    fillColor: 0xdbeafe,
    fillIntensity: 0.78,
    rimColor: 0xe2e8f0,
    rimIntensity: 0.72,
  };
}

/**
 * Returns dual-theme high-contrast colors for silhouette outlines, Plan A selection/measurement
 * pure outlines, and canvas-matched depth-cueing fog.
 */
export function getOutlineThemeColors(theme: ThemeMode): OutlineThemeColors {
  if (theme === 'light') {
    return {
      silhouette: 0x1c2430,
      selection: 0x1d4ed8,
      measurement: 0xd97706,
      fog: LIGHT_VIEWPORT_BG,
    };
  }
  return {
    silhouette: 0xdce6f5,
    selection: 0x38bdf8,
    measurement: 0xfbbf24,
    fog: DARK_VIEWPORT_BG,
  };
}

/**
 * Builds RGBA byte data for a 1D procedural toon step-gradient DataTexture.
 * Using RGBAFormat guarantees 4-byte row alignment and universal WebGL1/WebGL2 compatibility.
 */
export function buildToonGradientBytes(
  levels: readonly number[] = TOON_GRADIENT_LEVELS,
): Uint8Array {
  const safeLevels = levels.length > 0 ? levels : TOON_GRADIENT_LEVELS;
  const data = new Uint8Array(safeLevels.length * 4);
  for (let i = 0; i < safeLevels.length; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round(safeLevels[i]!)));
    const offset = i * 4;
    data[offset] = v;
    data[offset + 1] = v;
    data[offset + 2] = v;
    data[offset + 3] = 255;
  }
  return data;
}

/**
 * Computes proportional outline thickness multiplier for high-resolution PNG snapshots
 * so exported 2K/4K figures preserve the exact on-screen visual border weight ratio.
 */
export function computeSnapshotResolutionScale(
  targetHeightPx: number,
  liveEffectiveHeightPx: number,
): number {
  const safeTarget = Number.isFinite(targetHeightPx) ? Math.max(1, targetHeightPx) : 1;
  const safeLive = Number.isFinite(liveEffectiveHeightPx) ? Math.max(1, liveEffectiveHeightPx) : 1;
  const ratio = safeTarget / safeLive;
  return Math.max(0.25, Math.min(8, ratio));
}

/**
 * Computes world-space radius expansion deltaR corresponding to a target screen-space pixel
 * outline width for either Perspective or Orthographic projection, clamped safely to avoid
 * bloating on narrow mobile screens or extreme zoom-out distances.
 */
export function computeWorldOutlineDelta(
  targetPx: number,
  baseRadius: number,
  maxRatio: number,
  minDelta: number,
  params: OutlineProjectionParams,
): number {
  const safeRadius = Math.max(baseRadius, 1e-4);
  const maxDelta = Math.max(1e-4, safeRadius * Math.max(maxRatio, 0.01));
  const safeMinDelta = Math.min(Math.max(0, minDelta), maxDelta);
  const effectiveHeight = Math.max(1, params.viewportHeightPx);
  const safeZoom = Math.max(params.zoom, 1e-4);
  const resScale =
    params.resolutionScale !== undefined && Number.isFinite(params.resolutionScale)
      ? Math.max(0.1, params.resolutionScale)
      : 1;

  let worldPerPixel: number;
  if (params.mode === 'orthographic') {
    const frustumHeight = Math.max(params.orthoFrustumHeight ?? 1, 1e-4);
    worldPerPixel = frustumHeight / (effectiveHeight * safeZoom);
  } else {
    const fovDeg = Math.max(5, Math.min(175, params.perspFovDeg ?? 40));
    const viewDepth = Math.max(params.perspViewDepth ?? 1, 1e-3);
    const visibleWorldHeight =
      (2 * viewDepth * Math.tan((fovDeg * Math.PI) / 360)) / safeZoom;
    worldPerPixel = visibleWorldHeight / effectiveHeight;
  }

  const rawDelta = Math.max(0, targetPx) * resScale * worldPerPixel;
  if (!Number.isFinite(rawDelta)) {
    return safeMinDelta;
  }
  return Math.max(safeMinDelta, Math.min(maxDelta, rawDelta));
}

/**
 * Computes dynamic linear Fog near/far distances from camera forward depth to the crystal
 * bounding sphere so foreground atoms remain crisp while rear layers smoothly recede.
 */
export function computeDepthCueingFogRange(
  viewDepthToCenter: number,
  boundingRadius: number,
  cameraNear = 0.05,
): DepthCueingFogRange {
  const safeRadius = Number.isFinite(boundingRadius) ? Math.max(boundingRadius, 1.0) : 1.0;
  const safeDepth = Number.isFinite(viewDepthToCenter) ? Math.max(viewDepthToCenter, 0.5) : 0.5;
  const safeCamNear = Number.isFinite(cameraNear) ? Math.max(0.05, cameraNear) : 0.05;

  const near = Math.max(safeCamNear + 0.1, safeDepth - safeRadius * 0.15);
  const minSpan = Math.max(safeRadius * 1.4, 2.0);
  const far = Math.max(near + minSpan, safeDepth + safeRadius * 2.35);
  return { near, far };
}

/**
 * Resolves the active Fog hex color during PNG snapshot capture.
 * - Transparent exports always disable fog (returns null) to avoid dark/light background fringes.
 * - White exports match pure white (#FFFFFF) when depthCueing is enabled.
 * - Current-theme exports match the active viewport canvas background color.
 */
export function resolveSnapshotFogColor(
  depthCueing: boolean,
  background: SnapshotFogBackground,
  theme: ThemeMode,
): number | null {
  if (!depthCueing || background === 'transparent') {
    return null;
  }
  if (background === 'white') {
    return WHITE_SNAPSHOT_BG;
  }
  return getOutlineThemeColors(theme).fog;
}

/**
 * Splits highlighted atoms into measurement endpoints and non-overlapping selected atoms.
 * Measurement highlight strictly takes priority when an atom is both selected and measured.
 */
export function partitionHighlightAtoms(
  atoms: readonly RenderAtomInstance[],
  measurementAtoms: readonly RenderAtomInstance[],
): HighlightAtomPartition {
  const atomByKey = new Map<string, RenderAtomInstance>();
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i]!;
    atomByKey.set(atom.instanceKey, atom);
  }

  const measureKeySet = new Set<string>();
  const measured: RenderAtomInstance[] = [];
  for (let i = 0; i < measurementAtoms.length; i += 1) {
    const m = measurementAtoms[i]!;
    measureKeySet.add(m.instanceKey);
    measured.push(atomByKey.get(m.instanceKey) ?? m);
  }

  const selectedOnly: RenderAtomInstance[] = [];
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i]!;
    if (atom.isSelected && !measureKeySet.has(atom.instanceKey)) {
      selectedOnly.push(atom);
    }
  }

  return { selectedOnly, measured };
}
