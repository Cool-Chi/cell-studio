/**
 * Pure geometric distance and bond-angle measurements on rendered atom instances.
 *
 * Operates directly on the rendered Cartesian coordinates (`instance.cart`), so
 * measurements across periodic boundary images reflect the exact clicked atoms.
 */
import { dot3, norm3, sub3, type Vec3 } from '../core';
import type { AngleMeasurement, DistanceMeasurement, RenderAtomInstance } from './types';

const DEGENERATE_LENGTH_EPS = 1e-12;
const RAD_TO_DEG = 180 / Math.PI;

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
