import { describe, expect, it } from 'vitest';
import { dot3, norm3, sub3, type Vec3 } from '../../src/core';
import {
  alignCameraStateToBounds,
  applyClipboardCameraView,
  applyEulerOrQuaternionToCameraState,
  applyStepRotationToCameraState,
  cameraStateToQuaternion,
  eulerDegToQuaternion,
  flipCameraView180,
  parseCameraViewClipboard,
  quaternionToEulerDeg,
  serializeCameraViewClipboard,
  type CameraViewState,
} from '../../src/viewer/cameraMath';

/**
 * Independent analytical Rodrigues rotation matrix around an arbitrary unit axis `u` by `theta`.
 * Returns columns [right, up, back] forming an asymmetric non-diagonal SO(3) matrix (R != R^T).
 */
function rodriguesBasis(axis: Vec3, thetaRad: number): { right: Vec3; up: Vec3; back: Vec3 } {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const ux = axis[0] / len;
  const uy = axis[1] / len;
  const uz = axis[2] / len;
  const c = Math.cos(thetaRad);
  const s = Math.sin(thetaRad);
  const t = 1 - c;

  // R_ij = c*delta_ij + t*u_i*u_j + s*[u]_x_ij
  const r00 = c + t * ux * ux;
  const r01 = t * ux * uy - s * uz;
  const r02 = t * ux * uz + s * uy;

  const r10 = t * uy * ux + s * uz;
  const r11 = c + t * uy * uy;
  const r12 = t * uy * uz - s * ux;

  const r20 = t * uz * ux - s * uy;
  const r21 = t * uz * uy + s * ux;
  const r22 = c + t * uz * uz;

  // Verify asymmetry (R != R^T)
  expect(Math.abs(r01 - r10)).toBeGreaterThan(0.1);
  expect(Math.abs(r02 - r20)).toBeGreaterThan(0.1);

  return {
    right: [r00, r10, r20],
    up: [r01, r11, r21],
    back: [r02, r12, r22],
  };
}

describe('cameraMath headless quaternion, Euler, step, flip, clipboard & bounds alignment', () => {
  it('roundtrips asymmetric non-diagonal SO(3) orientation via quaternion <-> Euler < 1e-6', () => {
    const { up, back } = rodriguesBasis([0.37, -0.61, 0.70], 1.13);
    const target: Vec3 = [1.5, -2.0, 0.75];
    const dist = 14.5;
    const state: CameraViewState = {
      position: [
        target[0] + back[0] * dist,
        target[1] + back[1] * dist,
        target[2] + back[2] * dist,
      ],
      target,
      up,
      projection: 'orthographic',
      orthoHalfHeight: 6.25,
      fov: 38,
    };

    const q = cameraStateToQuaternion(state);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 7);

    const euler = quaternionToEulerDeg(q);
    const qFromEuler = eulerDegToQuaternion(euler);
    const dotQ = Math.abs(
      q.x * qFromEuler.x + q.y * qFromEuler.y + q.z * qFromEuler.z + q.w * qFromEuler.w,
    );
    expect(dotQ).toBeCloseTo(1, 6);

    const reconstructed = applyEulerOrQuaternionToCameraState(state, euler);
    const recBack = sub3(reconstructed.position, reconstructed.target);
    const recDist = norm3(recBack);
    expect(recDist).toBeCloseTo(dist, 6);
    expect(recBack[0] / recDist).toBeCloseTo(back[0], 6);
    expect(recBack[1] / recDist).toBeCloseTo(back[1], 6);
    expect(recBack[2] / recDist).toBeCloseTo(back[2], 6);
    expect(reconstructed.up[0]).toBeCloseTo(up[0], 6);
    expect(reconstructed.up[1]).toBeCloseTo(up[1], 6);
    expect(reconstructed.up[2]).toBeCloseTo(up[2], 6);
  });

  it('applies screen-relative Yaw, Pitch, and Roll step rotations preserving distance and orthonormality', () => {
    const base: CameraViewState = {
      position: [0, 0, 10],
      target: [0, 0, 0],
      up: [0, 1, 0],
      projection: 'perspective',
      orthoHalfHeight: 5,
      fov: 40,
    };

    // Yaw +90 deg around screen up (+Y) moves camera from +Z to +X (or -X) with up unchanged
    const yawed = applyStepRotationToCameraState(base, 'yaw', 90);
    expect(norm3(sub3(yawed.position, yawed.target))).toBeCloseTo(10, 6);
    expect(Math.abs(yawed.position[0])).toBeCloseTo(10, 6);
    expect(yawed.position[2]).toBeCloseTo(0, 6);
    expect(yawed.up[1]).toBeCloseTo(1, 6);

    // Roll +90 deg around viewing axis (+Z) keeps position fixed and rotates up by 90 deg
    const rolled = applyStepRotationToCameraState(base, 'roll', 90);
    expect(rolled.position[2]).toBeCloseTo(10, 6);
    expect(Math.abs(rolled.up[0])).toBeCloseTo(1, 6);
    expect(rolled.up[1]).toBeCloseTo(0, 6);
    expect(Math.abs(dot3(rolled.up, sub3(rolled.position, rolled.target)))).toBeLessThan(1e-6);

    // Pitch +15 deg preserves orthogonality and exact 15 deg angular change
    const pitched = applyStepRotationToCameraState(base, 'pitch', 15);
    const d0 = sub3(base.position, base.target);
    const d1 = sub3(pitched.position, pitched.target);
    const cosAngle = dot3(d0, d1) / (norm3(d0) * norm3(d1));
    expect(Math.acos(cosAngle) * (180 / Math.PI)).toBeCloseTo(15, 5);
    expect(Math.abs(dot3(pitched.up, d1))).toBeLessThan(1e-6);
  });

  it('flipCameraView180 reverses viewing direction while keeping camera up upright and distance fixed', () => {
    const { up, back } = rodriguesBasis([0.2, 0.9, -0.35], 0.77);
    const state: CameraViewState = {
      position: [1 + back[0] * 12, 2 + back[1] * 12, 3 + back[2] * 12],
      target: [1, 2, 3],
      up,
      projection: 'orthographic',
      orthoHalfHeight: 7,
      fov: 35,
    };

    const flipped = flipCameraView180(state);
    const dirBefore = sub3(state.position, state.target);
    const dirAfter = sub3(flipped.position, flipped.target);

    expect(norm3(dirAfter)).toBeCloseTo(norm3(dirBefore), 6);
    expect(dirAfter[0]).toBeCloseTo(-dirBefore[0], 6);
    expect(dirAfter[1]).toBeCloseTo(-dirBefore[1], 6);
    expect(dirAfter[2]).toBeCloseTo(-dirBefore[2], 6);
    expect(flipped.up[0]).toBeCloseTo(up[0], 6);
    expect(flipped.up[1]).toBeCloseTo(up[1], 6);
    expect(flipped.up[2]).toBeCloseTo(up[2], 6);
  });

  it('serializes and parses full angle+zoom clipboard payload, supports 4-tuple fallback, and rejects malformed inputs', () => {
    const { up, back } = rodriguesBasis([-0.4, 0.5, 0.76], 0.95);
    const state: CameraViewState = {
      position: [back[0] * 18, back[1] * 18, back[2] * 18],
      target: [0, 0, 0],
      up,
      projection: 'perspective',
      orthoHalfHeight: 9.5,
      fov: 42,
    };

    const raw = serializeCameraViewClipboard(state);
    const parsed = parseCameraViewClipboard(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.kind).toBe('full');

    const dest: CameraViewState = {
      position: [0, 0, 5],
      target: [1, 1, 1],
      up: [0, 1, 0],
      projection: 'orthographic',
      orthoHalfHeight: 3,
      fov: 30,
    };
    const applied = applyClipboardCameraView(dest, parsed!);
    expect(applied.projection).toBe('perspective');
    expect(applied.orthoHalfHeight).toBeCloseTo(9.5, 5);
    expect(applied.fov).toBeCloseTo(42, 5);
    expect(norm3(sub3(applied.position, applied.target))).toBeCloseTo(18, 5);

    // Legacy 4-tuple fallback
    const legacy = parseCameraViewClipboard('[0, 0, 0.70710678, 0.70710678]');
    expect(legacy?.kind).toBe('quaternion-only');
    const appliedLegacy = applyClipboardCameraView(dest, legacy!);
    expect(appliedLegacy.projection).toBe('orthographic');
    expect(appliedLegacy.orthoHalfHeight).toBe(3);

    // Strict rejection of malformed / non-finite / zero-norm inputs
    expect(parseCameraViewClipboard('')).toBeNull();
    expect(parseCameraViewClipboard('{bad json')).toBeNull();
    expect(parseCameraViewClipboard('[0, 0, 0, 0]')).toBeNull();
    expect(parseCameraViewClipboard('[1, 2, null, 4]')).toBeNull();
    expect(
      parseCameraViewClipboard(
        JSON.stringify({ v: 1, q: [0, 0, 0, 1], projection: 'orthographic', orthoHalfHeight: -1, distance: 10, fov: 35 }),
      ),
    ).toBeNull();
  });

  it('alignCameraStateToBounds copies identical bounds exactly and scales proportionally for larger supercells', () => {
    const { up, back } = rodriguesBasis([0.3, -0.5, 0.8], 0.6);
    const source: CameraViewState = {
      position: [2 + back[0] * 10, 2 + back[1] * 10, 2 + back[2] * 10],
      target: [2, 2, 2],
      up,
      projection: 'orthographic',
      orthoHalfHeight: 4,
      fov: 35,
    };
    const boundsA = { center: [2, 2, 2] as Vec3, boundingRadius: 3 };

    const same = alignCameraStateToBounds(source, boundsA, boundsA);
    expect(same.position).toEqual(source.position);
    expect(same.target).toEqual(source.target);
    expect(same.orthoHalfHeight).toBe(4);

    // 2x supercell shifted to center [6, 6, 6]
    const boundsB = { center: [6, 6, 6] as Vec3, boundingRadius: 6 };
    const scaled = alignCameraStateToBounds(source, boundsA, boundsB);
    expect(scaled.target).toEqual([6, 6, 6]);
    expect(scaled.orthoHalfHeight).toBeCloseTo(8, 6);
    expect(norm3(sub3(scaled.position, scaled.target))).toBeCloseTo(20, 6);
    expect(scaled.up[0]).toBeCloseTo(up[0], 6);
    expect(scaled.up[1]).toBeCloseTo(up[1], 6);
    expect(scaled.up[2]).toBeCloseTo(up[2], 6);
  });
});
