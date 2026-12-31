/**
 * Pure camera projection conversion, crystallographic axis alignment,
 * orientation quaternion / Euler conversion, clipboard serialization,
 * and cross-tab relative framing alignment math.
 *
 * Architecture invariant: zero Three.js, React, DOM, `../io`, or Node.js dependencies.
 */
import {
  add3,
  det3,
  dot3,
  fracToCart,
  norm3,
  scale3,
  sub3,
  wrapFrac,
  type Mat3,
  type StructureState,
  type Vec3,
} from '../core';
import type { AxisPreset, CameraPose, ProjectionMode } from './types';

const DEG_TO_HALF_RAD = Math.PI / 360;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const UP_COLLINEAR_THRESHOLD = 0.99;
const QUAT_MIN_NORM = 1e-6;
const GIMBAL_LOCK_THRESHOLD = 0.9999999;
const IDENTICAL_BOUNDS_EPSILON = 1e-6;

export interface CameraQuaternion {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface CameraEulerDeg {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type CameraStepAxis = 'yaw' | 'pitch' | 'roll';

/**
 * Pure headless camera snapshot shape (structurally compatible with `CameraSnapshotState`
 * in `src/io/types.ts` without introducing a `viewer -> io` circular dependency).
 */
export interface CameraViewState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly projection: ProjectionMode;
  readonly orthoHalfHeight: number;
  readonly fov: number;
}

export interface CameraBoundingSphere {
  readonly center: Vec3;
  readonly boundingRadius: number;
}

export interface CameraPoseClipboardPayload {
  readonly version: 1;
  readonly quaternion: CameraQuaternion;
  readonly projection: ProjectionMode;
  readonly orthoHalfHeight: number;
  readonly distance: number;
  readonly fov: number;
}

export type ParsedCameraViewClipboard =
  | {
      readonly kind: 'full';
      readonly payload: CameraPoseClipboardPayload;
    }
  | {
      readonly kind: 'quaternion-only';
      readonly quaternion: CameraQuaternion;
    };

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cleanVec3(v: Vec3): Vec3 {
  return [noNegZero(v[0]), noNegZero(v[1]), noNegZero(v[2])];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function normalize3(v: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const n = norm3(v);
  if (n < 1e-15) {
    return fallback;
  }
  return cleanVec3([v[0] / n, v[1] / n, v[2] / n]);
}

function normalizeQuaternion(q: CameraQuaternion): CameraQuaternion | null {
  if (
    !isFiniteNumber(q.x) ||
    !isFiniteNumber(q.y) ||
    !isFiniteNumber(q.z) ||
    !isFiniteNumber(q.w)
  ) {
    return null;
  }
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(len) || len <= QUAT_MIN_NORM) {
    return null;
  }
  const sign = q.w < -1e-12 ? -1 : 1;
  return {
    x: noNegZero((q.x / len) * sign),
    y: noNegZero((q.y / len) * sign),
    z: noNegZero((q.z / len) * sign),
    w: noNegZero((q.w / len) * sign),
  };
}

function multiplyQuaternions(a: CameraQuaternion, b: CameraQuaternion): CameraQuaternion {
  return {
    x: noNegZero(a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y),
    y: noNegZero(a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x),
    z: noNegZero(a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w),
    w: noNegZero(a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z),
  };
}

/**
 * Orthonormal camera local basis (`right`, `up`, `back`) matching Three.js camera lookAt.
 * `back` points from `target` toward `position`.
 */
function computeOrthonormalCameraBasis(
  position: Vec3,
  target: Vec3,
  upHint: Vec3,
): { readonly right: Vec3; readonly up: Vec3; readonly back: Vec3 } {
  const back = normalize3(sub3(position, target), [0, 0, 1]);
  let rawUp = normalize3(upHint, [0, 1, 0]);
  let rawRight = cross3(rawUp, back);
  if (norm3(rawRight) < 1e-9) {
    rawUp = Math.abs(dot3(back, [0, 1, 0])) > UP_COLLINEAR_THRESHOLD ? [0, 0, 1] : [0, 1, 0];
    rawRight = cross3(rawUp, back);
    if (norm3(rawRight) < 1e-9) {
      rawRight = cross3([1, 0, 0], back);
    }
  }
  const right = normalize3(rawRight, [1, 0, 0]);
  const up = normalize3(cross3(back, right), [0, 1, 0]);
  return { right, up, back };
}

function quaternionToCameraBasis(q: CameraQuaternion): {
  readonly right: Vec3;
  readonly up: Vec3;
  readonly back: Vec3;
} {
  const unit = normalizeQuaternion(q) ?? { x: 0, y: 0, z: 0, w: 1 };
  const { x, y, z, w } = unit;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;

  const right = normalize3([1 - (yy + zz), xy + wz, xz - wy], [1, 0, 0]);
  const up = normalize3([xy - wz, 1 - (xx + zz), yz + wx], [0, 1, 0]);
  const back = normalize3([xz + wy, yz - wx, 1 - (xx + yy)], [0, 0, 1]);
  return { right, up, back };
}

function basisToQuaternion(right: Vec3, up: Vec3, back: Vec3): CameraQuaternion {
  // Rotation matrix with columns [right, up, back]
  const m11 = right[0];
  const m12 = up[0];
  const m13 = back[0];
  const m21 = right[1];
  const m22 = up[1];
  const m23 = back[1];
  const m31 = right[2];
  const m32 = up[2];
  const m33 = back[2];

  const trace = m11 + m22 + m33;
  let q: CameraQuaternion;

  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    q = {
      w: 0.25 / s,
      x: (m32 - m23) * s,
      y: (m13 - m31) * s,
      z: (m21 - m12) * s,
    };
  } else if (m11 > m22 && m11 > m33) {
    const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m11 - m22 - m33));
    q = {
      w: (m32 - m23) / s,
      x: 0.25 * s,
      y: (m12 + m21) / s,
      z: (m13 + m31) / s,
    };
  } else if (m22 > m33) {
    const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m22 - m11 - m33));
    q = {
      w: (m13 - m31) / s,
      x: (m12 + m21) / s,
      y: 0.25 * s,
      z: (m23 + m32) / s,
    };
  } else {
    const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m33 - m11 - m22));
    q = {
      w: (m21 - m12) / s,
      x: (m13 + m31) / s,
      y: (m23 + m32) / s,
      z: 0.25 * s,
    };
  }

  return normalizeQuaternion(q) ?? { x: 0, y: 0, z: 0, w: 1 };
}

function isCameraQuaternion(
  input: CameraEulerDeg | CameraQuaternion,
): input is CameraQuaternion {
  return 'w' in input && typeof input.w === 'number';
}

/**
 * Convert perspective camera distance and vertical FOV (degrees) to the matching
 * orthographic frustum half-height at the target plane.
 */
export function orthoHalfHeightFromPerspective(distance: number, fovDeg: number): number {
  return distance * Math.tan(fovDeg * DEG_TO_HALF_RAD);
}

/**
 * Convert orthographic frustum half-height and vertical FOV (degrees) to the
 * matching perspective camera distance from the target plane.
 */
export function perspectiveDistanceFromOrtho(halfHeight: number, fovDeg: number): number {
  return halfHeight / Math.tan(fovDeg * DEG_TO_HALF_RAD);
}

/**
 * Compute camera pose (`position`, `target`, `up`) looking at `center` along a
 * direct (`±a/±b/±c`) or reciprocal (`±a* / ±b* / ±c*`) crystallographic axis.
 *
 * - For reciprocal presets, uses outward face normals (`a2 × a3`, `a3 × a1`, `a1 × a2`),
 *   flipped when `det(lattice) < 0` so `+a* · a1 > 0` holds for left-handed lattices too.
 * - Chooses `up = (0, 1, 0)` unless `|dot(viewDir, up)| > 0.99`, in which case `(0, 0, 1)`
 *   is used so camera `up` and viewing direction are never collinear.
 */
export function computeAxisCameraPose(
  lattice: Mat3,
  center: Vec3,
  preset: AxisPreset,
  distance: number,
): CameraPose {
  const [a1, a2, a3] = lattice;
  const handednessSign = det3(lattice) < 0 ? -1 : 1;

  let rawDir: Vec3;
  switch (preset) {
    case '+a':
      rawDir = a1;
      break;
    case '-a':
      rawDir = scale3(a1, -1);
      break;
    case '+b':
      rawDir = a2;
      break;
    case '-b':
      rawDir = scale3(a2, -1);
      break;
    case '+c':
      rawDir = a3;
      break;
    case '-c':
      rawDir = scale3(a3, -1);
      break;
    case '+a*':
      rawDir = scale3(cross3(a2, a3), handednessSign);
      break;
    case '-a*':
      rawDir = scale3(cross3(a2, a3), -handednessSign);
      break;
    case '+b*':
      rawDir = scale3(cross3(a3, a1), handednessSign);
      break;
    case '-b*':
      rawDir = scale3(cross3(a3, a1), -handednessSign);
      break;
    case '+c*':
      rawDir = scale3(cross3(a1, a2), handednessSign);
      break;
    case '-c*':
      rawDir = scale3(cross3(a1, a2), -handednessSign);
      break;
  }

  const dir = normalize3(rawDir);
  const rawPos = add3(center, scale3(dir, distance));
  const position: Vec3 = cleanVec3(rawPos);
  const target: Vec3 = cleanVec3(center);

  const primaryUp: Vec3 = [0, 1, 0];
  const fallbackUp: Vec3 = [0, 0, 1];
  const up: Vec3 = Math.abs(dot3(dir, primaryUp)) > UP_COLLINEAR_THRESHOLD ? fallbackUp : primaryUp;

  return { position, target, up };
}

/**
 * Derive the camera-to-world unit orientation quaternion from a camera pose/state.
 */
export function cameraStateToQuaternion(state: CameraPose): CameraQuaternion {
  const { right, up, back } = computeOrthonormalCameraBasis(
    state.position,
    state.target,
    state.up,
  );
  return basisToQuaternion(right, up, back);
}

/**
 * Convert a unit orientation quaternion to intrinsic XYZ Euler angles in degrees `[-180, 180]`.
 */
export function quaternionToEulerDeg(quaternion: CameraQuaternion): CameraEulerDeg {
  const { right, up, back } = quaternionToCameraBasis(quaternion);
  const m11 = right[0];
  const m12 = up[0];
  const m13 = back[0];
  const m22 = up[1];
  const m23 = back[1];
  const m32 = up[2];
  const m33 = back[2];

  const yRad = Math.asin(clamp(m13, -1, 1));
  let xRad: number;
  let zRad: number;

  if (Math.abs(m13) < GIMBAL_LOCK_THRESHOLD) {
    xRad = Math.atan2(-m23, m33);
    zRad = Math.atan2(-m12, m11);
  } else {
    xRad = Math.atan2(m32, m22);
    zRad = 0;
  }

  return {
    x: noNegZero(xRad * RAD_TO_DEG),
    y: noNegZero(yRad * RAD_TO_DEG),
    z: noNegZero(zRad * RAD_TO_DEG),
  };
}

/**
 * Convert intrinsic XYZ Euler angles (degrees) to a normalized unit quaternion.
 */
export function eulerDegToQuaternion(euler: CameraEulerDeg): CameraQuaternion {
  const hx = (isFiniteNumber(euler.x) ? euler.x : 0) * DEG_TO_HALF_RAD;
  const hy = (isFiniteNumber(euler.y) ? euler.y : 0) * DEG_TO_HALF_RAD;
  const hz = (isFiniteNumber(euler.z) ? euler.z : 0) * DEG_TO_HALF_RAD;

  const c1 = Math.cos(hx);
  const s1 = Math.sin(hx);
  const c2 = Math.cos(hy);
  const s2 = Math.sin(hy);
  const c3 = Math.cos(hz);
  const s3 = Math.sin(hz);

  return (
    normalizeQuaternion({
      x: s1 * c2 * c3 + c1 * s2 * s3,
      y: c1 * s2 * c3 - s1 * c2 * s3,
      z: c1 * c2 * s3 + s1 * s2 * c3,
      w: c1 * c2 * c3 - s1 * s2 * s3,
    }) ?? { x: 0, y: 0, z: 0, w: 1 }
  );
}

/**
 * Apply an intrinsic XYZ Euler angle triplet or unit quaternion to `state`,
 * preserving target, camera distance, projection mode, ortho half-height, and FOV.
 */
export function applyEulerOrQuaternionToCameraState<T extends CameraViewState>(
  state: T,
  orientation: CameraEulerDeg | CameraQuaternion,
): T {
  const rawQuat = isCameraQuaternion(orientation)
    ? orientation
    : eulerDegToQuaternion(orientation);
  const unitQuat = normalizeQuaternion(rawQuat) ?? cameraStateToQuaternion(state);
  const { up, back } = quaternionToCameraBasis(unitQuat);
  const dist = Math.max(norm3(sub3(state.position, state.target)), 1e-3);
  const nextPosition = cleanVec3(add3(state.target, scale3(back, dist)));

  return {
    ...state,
    position: nextPosition,
    target: cleanVec3(state.target),
    up: cleanVec3(up),
  };
}

/**
 * Apply an incremental screen-local rotation (`yaw`, `pitch`, or `roll`, in degrees)
 * relative to the current camera frame, preserving target, distance, projection, and zoom.
 */
export function applyStepRotationToCameraState<T extends CameraViewState>(
  state: T,
  axis: CameraStepAxis,
  angleDeg: number,
): T {
  if (!isFiniteNumber(angleDeg) || angleDeg === 0) {
    return {
      ...state,
      position: cleanVec3(state.position),
      target: cleanVec3(state.target),
      up: cleanVec3(state.up),
    };
  }

  const currentQuat = cameraStateToQuaternion(state);
  const halfRad = (angleDeg * DEG_TO_RAD) * 0.5;
  const sinH = Math.sin(halfRad);
  const cosH = Math.cos(halfRad);

  const localDelta: CameraQuaternion =
    axis === 'yaw'
      ? { x: 0, y: sinH, z: 0, w: cosH }
      : axis === 'pitch'
        ? { x: sinH, y: 0, z: 0, w: cosH }
        : { x: 0, y: 0, z: sinH, w: cosH };

  const nextQuat =
    normalizeQuaternion(multiplyQuaternions(currentQuat, localDelta)) ?? currentQuat;
  return applyEulerOrQuaternionToCameraState(state, nextQuat);
}

/**
 * Orbit the camera 180 degrees around its current orthonormal `up` vector so the user
 * views the exact opposite side of the crystal while remaining upright.
 */
export function flipCameraView180<T extends CameraViewState>(state: T): T {
  const { up, back } = computeOrthonormalCameraBasis(state.position, state.target, state.up);
  const dist = Math.max(norm3(sub3(state.position, state.target)), 1e-3);
  const flippedBack: Vec3 = cleanVec3(scale3(back, -1));
  const nextPosition = cleanVec3(add3(state.target, scale3(flippedBack, dist)));

  return {
    ...state,
    position: nextPosition,
    target: cleanVec3(state.target),
    up: cleanVec3(up),
  };
}

/**
 * Serialize complete camera view (orientation quaternion, projection, distance,
 * orthographic half-height, and vertical FOV) to a compact JSON clipboard string.
 */
export function serializeCameraViewClipboard(state: CameraViewState): string {
  const q = cameraStateToQuaternion(state);
  const distance = Math.max(norm3(sub3(state.position, state.target)), 1e-3);
  const orthoHalfHeight = Math.max(
    isFiniteNumber(state.orthoHalfHeight) ? state.orthoHalfHeight : 8,
    0.1,
  );
  const fov = clamp(isFiniteNumber(state.fov) ? state.fov : 40, 5, 175);

  return JSON.stringify({
    v: 1,
    q: [q.x, q.y, q.z, q.w],
    projection: state.projection,
    orthoHalfHeight: noNegZero(orthoHalfHeight),
    distance: noNegZero(distance),
    fov: noNegZero(fov),
  });
}

function parseQuaternionTuple(raw: unknown): CameraQuaternion | null {
  if (Array.isArray(raw) && raw.length === 4) {
    const [x, y, z, w] = raw;
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z) && isFiniteNumber(w)) {
      return normalizeQuaternion({ x, y, z, w });
    }
    return null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (
      isFiniteNumber(obj.x) &&
      isFiniteNumber(obj.y) &&
      isFiniteNumber(obj.z) &&
      isFiniteNumber(obj.w)
    ) {
      return normalizeQuaternion({ x: obj.x, y: obj.y, z: obj.z, w: obj.w });
    }
  }
  return null;
}

/**
 * Parse and strictly validate a clipboard camera view string.
 * Supports full CellStudio v1 payloads (angle + zoom + projection) as well as
 * plain 4-number quaternion arrays `[x, y, z, w]` for backward/external compatibility.
 * Returns `null` on malformed input, non-finite numbers, or degenerate quaternions (`norm <= 1e-6`).
 */
export function parseCameraViewClipboard(rawText: string): ParsedCameraViewClipboard | null {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  // Fallback compatibility: plain 4-number quaternion tuple `[x, y, z, w]`
  if (Array.isArray(parsed)) {
    const quaternion = parseQuaternionTuple(parsed);
    if (!quaternion) return null;
    return {
      kind: 'quaternion-only',
      quaternion,
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const version = record.v ?? record.version;
  if (version !== 1) {
    return null;
  }

  const quaternion = parseQuaternionTuple(record.q ?? record.quaternion);
  if (!quaternion) {
    return null;
  }

  const projection = record.projection;
  if (projection !== 'orthographic' && projection !== 'perspective') {
    return null;
  }

  const orthoHalfHeight = record.orthoHalfHeight;
  const distance = record.distance;
  const fov = record.fov;

  if (
    !isFiniteNumber(orthoHalfHeight) ||
    orthoHalfHeight <= 0 ||
    !isFiniteNumber(distance) ||
    distance <= 0 ||
    !isFiniteNumber(fov) ||
    fov <= 0 ||
    fov >= 180
  ) {
    return null;
  }

  return {
    kind: 'full',
    payload: {
      version: 1,
      quaternion,
      projection,
      orthoHalfHeight: noNegZero(orthoHalfHeight),
      distance: noNegZero(distance),
      fov: noNegZero(fov),
    },
  };
}

/**
 * Apply a parsed clipboard camera payload onto `currentState`.
 * Full payloads synchronize orientation, projection, distance, orthographic half-height, and FOV.
 * Legacy 4-number quaternion payloads update orientation while preserving current zoom and projection.
 */
export function applyClipboardCameraView<T extends CameraViewState>(
  currentState: T,
  parsed: ParsedCameraViewClipboard,
): T {
  if (parsed.kind === 'quaternion-only') {
    return applyEulerOrQuaternionToCameraState(currentState, parsed.quaternion);
  }

  const { payload } = parsed;
  const { up, back } = quaternionToCameraBasis(payload.quaternion);
  const clampedDistance = Math.max(payload.distance, 1e-3);
  const clampedOrthoHalfHeight = Math.max(payload.orthoHalfHeight, 0.1);
  const clampedFov = clamp(payload.fov, 5, 175);
  const target = cleanVec3(currentState.target);
  const position = cleanVec3(add3(target, scale3(back, clampedDistance)));

  return {
    ...currentState,
    position,
    target,
    up: cleanVec3(up),
    projection: payload.projection,
    orthoHalfHeight: noNegZero(clampedOrthoHalfHeight),
    fov: noNegZero(clampedFov),
  };
}

/**
 * Lightweight pure bounding-sphere estimator for a crystal structure (8 unit-cell
 * vertices + wrapped primary atom Cartesian coordinates) without building bonds or polyhedra.
 */
export function computeStructureBoundingSphere(structure: StructureState): CameraBoundingSphere {
  const [a1, a2, a3] = structure.lattice;
  const v000: Vec3 = [0, 0, 0];
  const v100 = a1;
  const v010 = a2;
  const v001 = a3;
  const v110 = add3(a1, a2);
  const v101 = add3(a1, a3);
  const v011 = add3(a2, a3);
  const v111 = add3(v110, a3);
  const vertices: readonly Vec3[] = [v000, v100, v010, v001, v110, v101, v011, v111];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const include = (p: Vec3): void => {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  };

  for (const v of vertices) include(v);

  const atomCarts: Vec3[] = new Array(structure.atoms.length);
  for (let i = 0; i < structure.atoms.length; i += 1) {
    const wrapped = wrapFrac(structure.atoms[i]!.frac);
    const cart = fracToCart(wrapped, structure.lattice);
    atomCarts[i] = cart;
    include(cart);
  }

  const center = cleanVec3([
    (minX + maxX) * 0.5,
    (minY + maxY) * 0.5,
    (minZ + maxZ) * 0.5,
  ]);

  let maxRadius = 0;
  for (const v of vertices) {
    const d = norm3(sub3(v, center));
    if (d > maxRadius) maxRadius = d;
  }
  for (const cart of atomCarts) {
    const d = norm3(sub3(cart, center));
    if (d > maxRadius) maxRadius = d;
  }

  return {
    center,
    boundingRadius: Math.max(maxRadius, 1e-3),
  };
}

/**
 * Align a source camera state onto a target structure's bounding sphere using
 * relative framing alignment:
 * - Identical cell bounds (same center and radius within 1e-6): exact pixel-identical copy.
 * - Different cell bounds: auto-centers on `targetBounds.center`, scales distance and
 *   `orthoHalfHeight` proportionally by `targetRadius / sourceRadius`, and preserves
 *   exact orientation quaternion, projection mode, and FOV.
 */
export function alignCameraStateToBounds<T extends CameraViewState>(
  sourceState: T,
  sourceBounds: CameraBoundingSphere,
  targetBounds: CameraBoundingSphere,
): T {
  const centerDelta = norm3(sub3(sourceBounds.center, targetBounds.center));
  const radiusDelta = Math.abs(sourceBounds.boundingRadius - targetBounds.boundingRadius);

  if (centerDelta <= IDENTICAL_BOUNDS_EPSILON && radiusDelta <= IDENTICAL_BOUNDS_EPSILON) {
    const { up } = computeOrthonormalCameraBasis(
      sourceState.position,
      sourceState.target,
      sourceState.up,
    );
    return {
      ...sourceState,
      position: cleanVec3(sourceState.position),
      target: cleanVec3(sourceState.target),
      up: cleanVec3(up),
    };
  }

  const sourceRadius = Math.max(sourceBounds.boundingRadius, 1e-3);
  const targetRadius = Math.max(targetBounds.boundingRadius, 1e-3);
  const radiusScale = targetRadius / sourceRadius;

  const { up, back } = computeOrthonormalCameraBasis(
    sourceState.position,
    sourceState.target,
    sourceState.up,
  );
  const sourceDist = Math.max(norm3(sub3(sourceState.position, sourceState.target)), 1e-3);
  const targetDist = Math.max(sourceDist * radiusScale, 1.0);
  const targetOrthoHalfHeight = Math.max(sourceState.orthoHalfHeight * radiusScale, 0.1);
  const targetCenter = cleanVec3(targetBounds.center);
  const targetPosition = cleanVec3(add3(targetCenter, scale3(back, targetDist)));

  return {
    ...sourceState,
    position: targetPosition,
    target: targetCenter,
    up: cleanVec3(up),
    orthoHalfHeight: noNegZero(targetOrthoHalfHeight),
  };
}

