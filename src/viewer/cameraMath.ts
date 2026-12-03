/**
 * Pure camera projection conversion and crystallographic axis alignment math.
 *
 * Supports seamless orthographic <-> perspective switching and real/reciprocal
 * crystallographic viewing directions (±a, ±b, ±c, ±a*, ±b*, ±c*).
 */
import { add3, det3, dot3, norm3, scale3, type Mat3, type Vec3 } from '../core';
import type { AxisPreset, CameraPose } from './types';

const DEG_TO_HALF_RAD = Math.PI / 360;
const UP_COLLINEAR_THRESHOLD = 0.99;

const noNegZero = (x: number): number => (x === 0 ? 0 : x);

function cross3(u: Vec3, v: Vec3): Vec3 {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function normalize3(v: Vec3): Vec3 {
  const n = norm3(v);
  if (n < 1e-15) {
    return [0, 0, 1];
  }
  return [noNegZero(v[0] / n), noNegZero(v[1] / n), noNegZero(v[2] / n)];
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
  const position: Vec3 = [noNegZero(rawPos[0]), noNegZero(rawPos[1]), noNegZero(rawPos[2])];
  const target: Vec3 = [noNegZero(center[0]), noNegZero(center[1]), noNegZero(center[2])];

  const primaryUp: Vec3 = [0, 1, 0];
  const fallbackUp: Vec3 = [0, 0, 1];
  const up: Vec3 = Math.abs(dot3(dir, primaryUp)) > UP_COLLINEAR_THRESHOLD ? fallbackUp : primaryUp;

  return { position, target, up };
}
