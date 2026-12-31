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
import {
  buildBondHighlightPairKey,
  type AngleHighlightAnnotation,
  type AtomHighlightAnnotation,
  type BondHighlightAnnotation,
  type RenderAtomInstance,
  type RenderBondHalf,
  type ShadingStyle,
  type ThemeMode,
} from '../viewer';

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
  annotation: 2.8,
  measurement: 2.85,
} as const;

export const OUTLINE_MAX_RATIO = {
  silhouetteAtom: 0.28,
  silhouetteBond: 0.52,
  selection: 0.45,
  annotation: 0.46,
  measurement: 0.48,
} as const;

export const OUTLINE_MIN_DELTA = {
  silhouetteAtom: 0.015,
  silhouetteBond: 0.01,
  selection: 0.03,
  annotation: 0.032,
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

export interface AnnotatedAtomEntry {
  readonly atom: RenderAtomInstance;
  readonly colorHex: string;
}

export interface HighlightAtomPartitionWithAnnotations extends HighlightAtomPartition {
  readonly annotated: readonly AnnotatedAtomEntry[];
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
    if (measureKeySet.has(m.instanceKey)) continue;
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

/**
 * Splits highlighted atoms into three mutually exclusive outline buckets with strict priority:
 * Measurement (renderOrder 5) > Selection (renderOrder 4) > Custom Highlight Annotation (renderOrder 4.5).
 * Matches custom atom annotations by physical `atomId` across all visible periodic images (ADR-087).
 */
export function partitionHighlightAtomsWithAnnotations(
  atoms: readonly RenderAtomInstance[],
  measurementAtoms: readonly RenderAtomInstance[],
  atomHighlights: readonly AtomHighlightAnnotation[],
): HighlightAtomPartitionWithAnnotations {
  const base = partitionHighlightAtoms(atoms, measurementAtoms);
  if (atomHighlights.length === 0) {
    return {
      selectedOnly: base.selectedOnly,
      measured: base.measured,
      annotated: [],
    };
  }

  const measureKeySet = new Set<string>();
  for (let i = 0; i < base.measured.length; i += 1) {
    measureKeySet.add(base.measured[i]!.instanceKey);
  }

  const colorByAtomId = new Map<string, string>();
  for (let i = 0; i < atomHighlights.length; i += 1) {
    const entry = atomHighlights[i]!;
    colorByAtomId.set(entry.atomId, entry.colorHex);
  }

  const annotated: AnnotatedAtomEntry[] = [];
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i]!;
    if (atom.isSelected || measureKeySet.has(atom.instanceKey)) continue;
    const colorHex = colorByAtomId.get(atom.atomId);
    if (colorHex !== undefined) {
      annotated.push({ atom, colorHex });
    }
  }

  return {
    selectedOnly: base.selectedOnly,
    measured: base.measured,
    annotated,
  };
}

/** Dashed bond cylinder visual calibration constants (M9.9 Phase 2). */
export const DASHED_BOND_RADIUS_RATIO = 0.85;
export const DASHED_BOND_DUTY_CYCLE = 0.55;
export const DASHED_BOND_LONG_THRESHOLD_ANGSTROM = 3.0;
export const DASHED_OUTLINE_AXIAL_GAP_RATIO = 0.35;

export interface BondCylinderSegment {
  readonly center: readonly [number, number, number];
  readonly direction: readonly [number, number, number];
  readonly length: number;
  readonly radius: number;
  readonly colorHex: string;
  readonly isDashed: boolean;
  readonly gapWidth: number;
  readonly fromAtomId: string;
  readonly toAtomId: string;
}

export interface BondOutlineScale {
  readonly radius: number;
  readonly length: number;
}

/**
 * Returns the even total segment count for a full dashed bond (6 for shorter bonds
 * under 3.0 A, 8 for longer bonds at or above 3.0 A). An even total guarantees an
 * open gap symmetrically centered at the bond midpoint so each mini-cylinder carries
 * a single pure atom color with zero mid-dash color seam.
 */
export function computeDashedTotalSegmentCount(bondLength: number): number {
  if (!Number.isFinite(bondLength) || bondLength < DASHED_BOND_LONG_THRESHOLD_ANGSTROM) {
    return 6;
  }
  return 8;
}

/**
 * Expands a single `RenderBondHalf` into either 1 solid cylinder or `N/2` evenly spaced
 * 3D mini-cylinders (`style === 'dashed'`) inheriting the owning atom's element color.
 *
 * Each half-bond of length `halfLength` is partitioned into `k = N/2` equal slots of width
 * `pitch = halfLength / k`. Placing each dash of length `0.55 * pitch` at the slot center
 * leaves `0.225 * pitch` open before the midpoint on each half, forming an exact `0.45 * pitch`
 * gap across the bond midpoint identical to every interior gap.
 */
export function expandBondHalfToCylinders(
  half: RenderBondHalf,
  out: BondCylinderSegment[] = [],
): BondCylinderSegment[] {
  const dx = half.to[0] - half.from[0];
  const dy = half.to[1] - half.from[1];
  const dz = half.to[2] - half.from[2];
  const halfLength = Math.hypot(dx, dy, dz);

  if (
    !Number.isFinite(halfLength) ||
    halfLength < 1e-8 ||
    !Number.isFinite(half.radius) ||
    half.radius <= 0
  ) {
    return out;
  }

  const invLen = 1 / halfLength;
  const dir: readonly [number, number, number] = [dx * invLen, dy * invLen, dz * invLen];

  if (half.style !== 'dashed') {
    out.push({
      center: [
        (half.from[0] + half.to[0]) * 0.5,
        (half.from[1] + half.to[1]) * 0.5,
        (half.from[2] + half.to[2]) * 0.5,
      ],
      direction: dir,
      length: halfLength,
      radius: half.radius,
      colorHex: half.colorHex,
      isDashed: false,
      gapWidth: 0,
      fromAtomId: half.fromAtomId,
      toAtomId: half.toAtomId,
    });
    return out;
  }

  const fullBondLength =
    Number.isFinite(half.bondLength) && half.bondLength > 0 ? half.bondLength : halfLength * 2;
  const totalSegments = computeDashedTotalSegmentCount(fullBondLength);
  const halfSegments = totalSegments / 2;
  const pitch = halfLength / halfSegments;
  const dashLength = pitch * DASHED_BOND_DUTY_CYCLE;
  const gapWidth = pitch * (1 - DASHED_BOND_DUTY_CYCLE);
  const dashRadius = half.radius * DASHED_BOND_RADIUS_RATIO;

  for (let i = 0; i < halfSegments; i += 1) {
    const offset = (i + 0.5) * pitch;
    out.push({
      center: [
        half.from[0] + dir[0] * offset,
        half.from[1] + dir[1] * offset,
        half.from[2] + dir[2] * offset,
      ],
      direction: dir,
      length: dashLength,
      radius: dashRadius,
      colorHex: half.colorHex,
      isDashed: true,
      gapWidth,
      fromAtomId: half.fromAtomId,
      toAtomId: half.toAtomId,
    });
  }

  return out;
}

/**
 * Expands all `RenderBondHalf` entries in a scene into a flat cylinder list ready for
 * single-batch `InstancedMesh` rendering (zero extra draw calls for dashed bonds).
 */
export function expandBondHalvesToCylinders(
  bondHalves: readonly RenderBondHalf[],
): BondCylinderSegment[] {
  const result: BondCylinderSegment[] = [];
  for (let i = 0; i < bondHalves.length; i += 1) {
    expandBondHalfToCylinders(bondHalves[i]!, result);
  }
  return result;
}

/**
 * Applies custom bond highlight color and radius multiplier overrides across all periodic
 * images of each undirected physical atom pair `(atomIdA, atomIdB)` for single-batch
 * `bondMesh` rendering (ADR-034, ADR-087).
 */
export function applyBondHighlightOverrides(
  baseSegments: readonly BondCylinderSegment[],
  bondHighlights: readonly BondHighlightAnnotation[],
): readonly BondCylinderSegment[] {
  if (baseSegments.length === 0 || bondHighlights.length === 0) {
    return baseSegments;
  }

  const byPairKey = new Map<string, BondHighlightAnnotation>();
  for (let i = 0; i < bondHighlights.length; i += 1) {
    const hl = bondHighlights[i]!;
    byPairKey.set(buildBondHighlightPairKey(hl.atomIdA, hl.atomIdB), hl);
  }

  let anyModified = false;
  const result: BondCylinderSegment[] = new Array(baseSegments.length);
  for (let i = 0; i < baseSegments.length; i += 1) {
    const seg = baseSegments[i]!;
    const hl = byPairKey.get(buildBondHighlightPairKey(seg.fromAtomId, seg.toAtomId));
    if (hl) {
      anyModified = true;
      result[i] = {
        ...seg,
        radius: seg.radius * hl.thicknessMultiplier,
        colorHex: hl.colorHex,
      };
    } else {
      result[i] = seg;
    }
  }
  return anyModified ? result : baseSegments;
}

/**
 * Builds flat triangle-fan vertex coordinates `[x0, y0, z0, ...]` for a translucent 3D
 * angle highlight sector spanning `(vertex, arcPoints[i], arcPoints[i + 1])`.
 * Returns an empty Float32Array for degenerate or collinear configurations (`arcPoints.length < 2`).
 */
export function buildAngleSectorGeometryData(
  vertex: readonly [number, number, number],
  arcPoints: readonly (readonly [number, number, number])[],
): Float32Array {
  if (arcPoints.length < 2) {
    return new Float32Array(0);
  }
  const triCount = arcPoints.length - 1;
  const positions = new Float32Array(triCount * 9);
  for (let i = 0; i < triCount; i += 1) {
    const p1 = arcPoints[i]!;
    const p2 = arcPoints[i + 1]!;
    const offset = i * 9;
    positions[offset] = vertex[0];
    positions[offset + 1] = vertex[1];
    positions[offset + 2] = vertex[2];
    positions[offset + 3] = p1[0];
    positions[offset + 4] = p1[1];
    positions[offset + 5] = p1[2];
    positions[offset + 6] = p2[0];
    positions[offset + 7] = p2[1];
    positions[offset + 8] = p2[2];
  }
  return positions;
}

/**
 * Resolves the 3 rendered atom instances `(a, vertex, c)` for an `AngleHighlightAnnotation`.
 * Prefers exact `instanceKeys` captured from a measurement when still visible; otherwise
 * picks a primary-cell vertex instance and the nearest visible periodic images of endpoints `a` and `c`.
 */
export function resolveAngleHighlightTriplet(
  annotation: AngleHighlightAnnotation,
  atoms: readonly RenderAtomInstance[],
): readonly [RenderAtomInstance, RenderAtomInstance, RenderAtomInstance] | null {
  if (atoms.length === 0) return null;

  if (annotation.instanceKeys) {
    const [ka, kv, kc] = annotation.instanceKeys;
    let instA: RenderAtomInstance | undefined;
    let instV: RenderAtomInstance | undefined;
    let instC: RenderAtomInstance | undefined;
    for (let i = 0; i < atoms.length; i += 1) {
      const atom = atoms[i]!;
      if (atom.instanceKey === ka) instA = atom;
      else if (atom.instanceKey === kv) instV = atom;
      else if (atom.instanceKey === kc) instC = atom;
    }
    if (instA && instV && instC) {
      return [instA, instV, instC];
    }
  }

  let vertex: RenderAtomInstance | null = null;
  const candidatesA: RenderAtomInstance[] = [];
  const candidatesC: RenderAtomInstance[] = [];

  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i]!;
    if (atom.atomId === annotation.vertexAtomId) {
      if (vertex === null || (vertex.isBoundaryImage && !atom.isBoundaryImage)) {
        vertex = atom;
      }
    }
    if (atom.atomId === annotation.atomIdA) {
      candidatesA.push(atom);
    }
    if (atom.atomId === annotation.atomIdC) {
      candidatesC.push(atom);
    }
  }

  if (!vertex || candidatesA.length === 0 || candidatesC.length === 0) {
    return null;
  }

  const pickClosest = (
    list: readonly RenderAtomInstance[],
    origin: readonly [number, number, number],
  ): RenderAtomInstance => {
    let best = list[0]!;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i]!;
      const dx = item.cart[0] - origin[0];
      const dy = item.cart[1] - origin[1];
      const dz = item.cart[2] - origin[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = item;
      }
    }
    return best;
  };

  return [
    pickClosest(candidatesA, vertex.cart),
    vertex,
    pickClosest(candidatesC, vertex.cart),
  ];
}

/**
 * Computes silhouette outline dimensions for a bond cylinder segment.
 * - Solid half-bonds expand radially only so paired halves meet cleanly at the midpoint
 *   without back-face cap z-fighting.
 * - Dashed mini-cylinders expand radially plus a gap-safe axial margin on both end caps
 *   (capped at `gapWidth * 0.35` per end) so floating dashes stay crisply outlined without
 *   bridging across adjacent gaps.
 */
export function computeBondOutlineScale(
  segment: Pick<BondCylinderSegment, 'radius' | 'length' | 'isDashed' | 'gapWidth'>,
  radialDelta: number,
): BondOutlineScale {
  const safeDelta = Number.isFinite(radialDelta) ? Math.max(0, radialDelta) : 0;
  const outRadius = Math.max(0, segment.radius) + safeDelta;
  if (!segment.isDashed) {
    return {
      radius: outRadius,
      length: Math.max(0, segment.length),
    };
  }
  const maxAxialPerEnd = Math.max(0, segment.gapWidth * DASHED_OUTLINE_AXIAL_GAP_RATIO);
  const axialPerEnd = Math.min(safeDelta, maxAxialPerEnd);
  return {
    radius: outRadius,
    length: Math.max(0, segment.length) + 2 * axialPerEnd,
  };
}

/**
 * Maps a rendered atom instance (primary, boundary image, or Boundary Mode 2 completed atom)
 * back to its canonical picking `HitCandidate` referencing the underlying structure atom.
 */
export function buildHitCandidateFromAtom(
  atom: RenderAtomInstance,
  cameraDistance: number,
): {
  readonly instanceKey: string;
  readonly atomIndex: number;
  readonly atomId: string;
  readonly element: string;
  readonly rawLabel: string;
  readonly frac: RenderAtomInstance['frac'];
  readonly imageShift: RenderAtomInstance['imageShift'];
  readonly cameraDistance: number;
  readonly isBoundaryCompleted: boolean;
} {
  return {
    instanceKey: atom.instanceKey,
    atomIndex: atom.atomIndex,
    atomId: atom.atomId,
    element: atom.element,
    rawLabel: atom.rawLabel,
    frac: atom.frac,
    imageShift: atom.imageShift,
    cameraDistance,
    isBoundaryCompleted: atom.isBoundaryCompleted === true,
  };
}
