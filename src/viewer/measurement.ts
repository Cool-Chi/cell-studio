/**
 * Pure geometric distance and bond-angle measurements on rendered atom instances.
 *
 * Operates directly on the rendered Cartesian coordinates (`instance.cart`), so
 * measurements across periodic boundary images reflect the exact clicked atoms.
 */
import { dot3, norm3, sub3, type Vec3 } from '../core';
import type {
  AngleMeasurement,
  DistanceMeasurement,
  MeasurementLabelDescriptor,
  MeasurementMode,
  MeasurementRecord,
  RenderAtomInstance,
  ResolvedMeasurement,
} from './types';

const DEGENERATE_LENGTH_EPS = 1e-12;
const COLLINEAR_ANGLE_EPS = 1e-4;
const RAD_TO_DEG = 180 / Math.PI;
export const ANGLE_ARC_SEGMENTS = 24;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

/**
 * Measure Euclidean distance, displacement vector (`b - a`), and midpoint between two
 * rendered atom instances.
 */
export function measureDistance(
  a: RenderAtomInstance,
  b: RenderAtomInstance,
): DistanceMeasurement {
  const rawDelta = sub3(b.cart, a.cart);
  const deltaCart: Vec3 = [
    noNegZero(rawDelta[0]),
    noNegZero(rawDelta[1]),
    noNegZero(rawDelta[2]),
  ];
  const distance = norm3(deltaCart);
  const midpoint: Vec3 = [
    noNegZero((a.cart[0] + b.cart[0]) * 0.5),
    noNegZero((a.cart[1] + b.cart[1]) * 0.5),
    noNegZero((a.cart[2] + b.cart[2]) * 0.5),
  ];

  return {
    distance,
    deltaCart,
    midpoint,
  };
}

/**
 * Measure bond angle ∠a-vertex-c in degrees along with leg distances `d12` and `d23`.
 * Never returns `NaN`: returns `{ angleDeg: 0, d12, d23, degenerate: true }` if
 * either leg length is `< 1e-12 Å`.
 */
export function measureAngle(
  a: RenderAtomInstance,
  vertex: RenderAtomInstance,
  c: RenderAtomInstance,
): AngleMeasurement {
  const u = sub3(a.cart, vertex.cart);
  const v = sub3(c.cart, vertex.cart);
  const d12 = norm3(u);
  const d23 = norm3(v);

  if (d12 < DEGENERATE_LENGTH_EPS || d23 < DEGENERATE_LENGTH_EPS) {
    return {
      angleDeg: 0,
      d12,
      d23,
      degenerate: true,
    };
  }

  const rawCos = dot3(u, v) / (d12 * d23);
  const clampedCos = Math.min(1, Math.max(-1, rawCos));
  const angleDeg = Math.acos(clampedCos) * RAD_TO_DEG;

  return {
    angleDeg,
    d12,
    d23,
    degenerate: false,
  };
}

export function formatDistanceLabel(distance: number): string {
  return `${distance.toFixed(3)} Å`;
}

export function formatAngleLabel(angle: AngleMeasurement): string {
  return angle.degenerate ? 'Degenerate' : `${angle.angleDeg.toFixed(2)}°`;
}

/**
 * Compute 3D circular arc polyline points around `vertex` interpolated in the
 * plane spanned by `u12 = normalize(a - vertex)` and `u23 = normalize(c - vertex)`.
 * Returns an empty array for degenerate or collinear (0° / 180°) configurations.
 */
export function computeAngleArcPoints(
  a: Vec3,
  vertex: Vec3,
  c: Vec3,
  segments = ANGLE_ARC_SEGMENTS,
): readonly Vec3[] {
  const u = sub3(a, vertex);
  const v = sub3(c, vertex);
  const d12 = norm3(u);
  const d23 = norm3(v);
  if (d12 < DEGENERATE_LENGTH_EPS || d23 < DEGENERATE_LENGTH_EPS) {
    return [];
  }

  const u12: Vec3 = [u[0] / d12, u[1] / d12, u[2] / d12];
  const u23: Vec3 = [v[0] / d23, v[1] / d23, v[2] / d23];
  const cosTheta = Math.min(1, Math.max(-1, dot3(u12, u23)));
  const theta = Math.acos(cosTheta);
  if (theta < COLLINEAR_ANGLE_EPS || Math.PI - theta < COLLINEAR_ANGLE_EPS) {
    return [];
  }

  // Orthogonal tangent vector w in the (u12, u23) plane via Gram-Schmidt
  const wRaw: Vec3 = [
    u23[0] - cosTheta * u12[0],
    u23[1] - cosTheta * u12[1],
    u23[2] - cosTheta * u12[2],
  ];
  const wLen = norm3(wRaw);
  if (wLen < DEGENERATE_LENGTH_EPS) {
    return [];
  }
  const w: Vec3 = [wRaw[0] / wLen, wRaw[1] / wLen, wRaw[2] / wLen];

  const minLeg = Math.min(d12, d23);
  const radius = Math.min(minLeg * 0.45, Math.max(0.25, Math.min(1.05, minLeg * 0.36)));
  const stepCount = Math.max(2, Math.floor(segments));
  const points: Vec3[] = [];
  for (let i = 0; i <= stepCount; i += 1) {
    const phi = (theta * i) / stepCount;
    const cPhi = Math.cos(phi);
    const sPhi = Math.sin(phi);
    points.push([
      noNegZero(vertex[0] + radius * (cPhi * u12[0] + sPhi * w[0])),
      noNegZero(vertex[1] + radius * (cPhi * u12[1] + sPhi * w[1])),
      noNegZero(vertex[2] + radius * (cPhi * u12[2] + sPhi * w[2])),
    ]);
  }
  return points;
}

/**
 * Compute world-space anchor for an angle measurement badge. Places the anchor
 * just outside the arc midpoint along the angle bisector when an arc exists,
 * falling back to `vertex` for collinear/degenerate angles.
 */
export function computeAngleLabelAnchor(
  vertex: Vec3,
  arcPoints: readonly Vec3[],
): Vec3 {
  if (arcPoints.length > 0) {
    const mid = arcPoints[Math.floor(arcPoints.length / 2)]!;
    const dir = sub3(mid, vertex);
    if (norm3(dir) >= DEGENERATE_LENGTH_EPS) {
      const nudge = 1.24;
      return [
        noNegZero(vertex[0] + dir[0] * nudge),
        noNegZero(vertex[1] + dir[1] * nudge),
        noNegZero(vertex[2] + dir[2] * nudge),
      ];
    }
  }
  return [noNegZero(vertex[0]), noNegZero(vertex[1]), noNegZero(vertex[2])];
}

/**
 * Undirected canonical deduplication key:
 * - distance: [a, b] === [b, a]
 * - angle: [a, vertex, c] === [c, vertex, a]
 */
export function buildMeasurementCanonicalKey(
  kind: MeasurementMode,
  instanceKeys: readonly string[],
): string {
  if (kind === 'distance' && instanceKeys.length === 2) {
    const a = instanceKeys[0]!;
    const b = instanceKeys[1]!;
    return a <= b ? `distance:${a}|${b}` : `distance:${b}|${a}`;
  }
  if (kind === 'angle' && instanceKeys.length === 3) {
    const a = instanceKeys[0]!;
    const v = instanceKeys[1]!;
    const c = instanceKeys[2]!;
    return a <= c ? `angle:${a}|${v}|${c}` : `angle:${c}|${v}|${a}`;
  }
  return `${kind}:${instanceKeys.join('|')}`;
}

/**
 * Pure headless pruning after structure edits / Undo / Redo:
 * retains only records whose arity is valid and whose `instanceKeys` all still exist
 * in `validInstanceKeys`. Returns the original array reference when unchanged.
 */
export function pruneMeasurementsForInstances(
  measurements: readonly MeasurementRecord[],
  validInstanceKeys: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): readonly MeasurementRecord[] {
  if (measurements.length === 0) return measurements;
  let pruned = false;
  const surviving: MeasurementRecord[] = [];
  for (let i = 0; i < measurements.length; i += 1) {
    const record = measurements[i]!;
    const requiredArity = record.kind === 'distance' ? 2 : 3;
    const isValid =
      record.instanceKeys.length === requiredArity &&
      record.instanceKeys.every((key) => validInstanceKeys.has(key));
    if (isValid) {
      surviving.push(record);
    } else {
      pruned = true;
    }
  }
  return pruned ? surviving : measurements;
}

/**
 * Resolve persisted measurement records against the current rendered atom lookup map.
 */
export function resolveMeasurements(
  measurements: readonly MeasurementRecord[],
  atomByKey: ReadonlyMap<string, RenderAtomInstance>,
): readonly ResolvedMeasurement[] {
  if (measurements.length === 0) return [];
  const resolved: ResolvedMeasurement[] = [];
  for (let i = 0; i < measurements.length; i += 1) {
    const record = measurements[i]!;
    if (record.kind === 'distance' && record.instanceKeys.length === 2) {
      const a = atomByKey.get(record.instanceKeys[0]!);
      const b = atomByKey.get(record.instanceKeys[1]!);
      if (!a || !b) continue;
      resolved.push({
        id: record.id,
        kind: 'distance',
        atoms: [a, b],
        distance: measureDistance(a, b),
      });
    } else if (record.kind === 'angle' && record.instanceKeys.length === 3) {
      const a = atomByKey.get(record.instanceKeys[0]!);
      const v = atomByKey.get(record.instanceKeys[1]!);
      const c = atomByKey.get(record.instanceKeys[2]!);
      if (!a || !v || !c) continue;
      const angle = measureAngle(a, v, c);
      const arcPoints = angle.degenerate ? [] : computeAngleArcPoints(a.cart, v.cart, c.cart);
      const labelAnchor = computeAngleLabelAnchor(v.cart, arcPoints);
      resolved.push({
        id: record.id,
        kind: 'angle',
        atoms: [a, v, c],
        angle,
        arcPoints,
        labelAnchor,
      });
    }
  }
  return resolved;
}

/**
 * Deduplicated union of all atom instances referenced by completed measurements
 * and in-progress pending picks, fed into `ViewportSceneMeshes` highlights (ADR-025).
 */
export function collectHighlightedMeasurementAtoms(
  resolvedMeasurements: readonly ResolvedMeasurement[],
  pendingAtoms: readonly RenderAtomInstance[],
): readonly RenderAtomInstance[] {
  if (resolvedMeasurements.length === 0 && pendingAtoms.length === 0) return [];
  const seen = new Set<string>();
  const out: RenderAtomInstance[] = [];
  const addAtom = (atom: RenderAtomInstance): void => {
    if (seen.has(atom.instanceKey)) return;
    seen.add(atom.instanceKey);
    out.push(atom);
  };
  for (let i = 0; i < resolvedMeasurements.length; i += 1) {
    const rec = resolvedMeasurements[i]!;
    for (let j = 0; j < rec.atoms.length; j += 1) {
      addAtom(rec.atoms[j]!);
    }
  }
  for (let i = 0; i < pendingAtoms.length; i += 1) {
    addAtom(pendingAtoms[i]!);
  }
  return out;
}

/**
 * Single-source headless label descriptors shared by live 3D overlays and PNG export:
 * - Numbered point markers (`1`, `2`, `3`) appear ONLY for in-progress `pendingAtoms`.
 * - Completed distance records emit their midpoint distance label with `measurementId`.
 * - Completed angle records emit ONLY their angle label with `measurementId`.
 */
export function buildMeasurementLabelDescriptors(
  resolvedMeasurements: readonly ResolvedMeasurement[],
  pendingAtoms: readonly RenderAtomInstance[],
): readonly MeasurementLabelDescriptor[] {
  const descriptors: MeasurementLabelDescriptor[] = [];

  for (let i = 0; i < pendingAtoms.length; i += 1) {
    const atom = pendingAtoms[i]!;
    descriptors.push({
      id: `pending-pt-${i}`,
      kind: 'point',
      text: `${i + 1}`,
      worldPosition: atom.cart,
      screenOffsetY: -16,
    });
  }

  for (let i = 0; i < resolvedMeasurements.length; i += 1) {
    const rec = resolvedMeasurements[i]!;
    if (rec.kind === 'distance') {
      descriptors.push({
        id: `dist-${rec.id}`,
        measurementId: rec.id,
        kind: 'distance',
        text: formatDistanceLabel(rec.distance.distance),
        worldPosition: rec.distance.midpoint,
        screenOffsetY: 0,
      });
    } else {
      descriptors.push({
        id: `angle-${rec.id}`,
        measurementId: rec.id,
        kind: 'angle',
        text: formatAngleLabel(rec.angle),
        worldPosition: rec.labelAnchor,
        screenOffsetY: rec.arcPoints.length > 0 ? 0 : 22,
      });
    }
  }

  return descriptors;
}
